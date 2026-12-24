'use strict';

// Bank feed B (TaleFin) mapping. The provider gives accounts and transactions
// new ids whenever it could, and never says they stay the same from one refresh
// to the next, so ours are worked out from what the row says. Otherwise a
// refresh could replace every transaction and lose the member's categories.

const crypto = require('crypto');
const { createMapping } = require('./bankfeed-mapping-core');
const { providerError, toSydneyDate } = require('./bankfeed-shared');

const PROVIDER = 'bankfeed-b';
const LOAN_TYPES = new Set(['LN', 'CLN', 'HLN', 'PLN']);
// The provider's account types, as Consumer Data Right categories where one fits.
const CATEGORIES = Object.freeze({
  TRANSACTION: 'TRANS_AND_SAVINGS_ACCOUNTS', SAVINGS: 'TRANS_AND_SAVINGS_ACCOUNTS',
  CC: 'CRED_AND_CHRG_CARDS', MC: 'CRED_AND_CHRG_CARDS', VC: 'CRED_AND_CHRG_CARDS', AMEX: 'CRED_AND_CHRG_CARDS',
  HLN: 'RESIDENTIAL_MORTGAGES', PLN: 'PERS_LOANS', LN: 'BUSINESS_LOANS', CLN: 'BUSINESS_LOANS', TRAVEL: 'TRAVEL_CARDS',
});
const WORDS = Object.freeze({ SUPER: 'super', INVEST: 'investment', SAVINGS: 'savings' });

const unexpected = (label) => providerError(PROVIDER, `${PROVIDER} returned an unexpected shape on ${label}`);
const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');

/** An id that is the same on every import, keyed so it can't be turned back into account details. */
function stableId(memberKey, parts) {
  return crypto.createHmac('sha256', String(memberKey)).update(JSON.stringify(parts)).digest('base64url').slice(0, 32);
}

function money(value, label) {
  const text = clean(value).replace(/,/g, '');
  if (!/^[+-]?\d+(\.\d+)?$/.test(text)) throw unexpected(label);
  return Number(text);
}

/**
 * The accounts of one report, in the shape the import reads. A full account
 * number says which account it is, so one listed under two profiles counts
 * once. Without one (missing or masked), accounts that look the same are told
 * apart by name, then numbered, so none is lost.
 */
function reportAccounts(report, { memberKey, bankName }) {
  if (!Array.isArray(report?.profiles)) throw unexpected('report');
  const byRow = new Map();
  for (const profile of report.profiles) {
    if (!Array.isArray(profile?.accounts)) throw unexpected('report accounts');
    for (const row of profile.accounts) {
      if (!row || !/^[A-Za-z0-9-]{1,64}$/.test(String(row.id ?? ''))) throw unexpected('report accounts');
      if (!byRow.has(String(row.id))) byRow.set(String(row.id), row);
    }
  }
  const raw = [...byRow.values()];
  const identity = (row) => [clean(bankName), clean(row.bsb), clean(row.number), clean(row.type)];
  const seen = new Map();
  for (const row of raw) {
    const key = JSON.stringify(identity(row));
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const used = new Map();
  const accounts = new Map();
  for (const row of raw) {
    const parts = identity(row);
    const fullNumber = /^\d{5,}$/.test(parts[2].replace(/[\s-]/g, ''));
    let idParts = parts;
    if (!fullNumber && (!parts[2] || seen.get(JSON.stringify(parts)) > 1)) {
      idParts = [...parts, clean(row.nickname)];
      const key = JSON.stringify(idParts);
      const nth = (used.get(key) || 0) + 1;
      used.set(key, nth);
      if (nth > 1) idParts = [...idParts, nth];
    }
    const id = stableId(memberKey, idParts);
    if (accounts.has(id)) continue;
    const type = parts[3].toUpperCase();
    const amount = money(row.balance, 'account balance');
    accounts.set(id, {
      account_id: id,
      provider_account_id: String(row.id),
      name: clean(row.nickname) || clean(row.type_display),
      institution_name: clean(bankName),
      type: WORDS[type] || '',
      product_category: CATEGORIES[type],
      // A loan is always money owed. TODO(sandbox): confirm a card that owes
      // money comes through as a negative balance, as the app expects.
      balance: { amount: LOAN_TYPES.has(type) ? -Math.abs(amount) : amount, available: row.available ?? null },
    });
  }
  return [...accounts.values()];
}

/** Transactions in the shape the import reads. Identical rows on one day are numbered. */
function accountTransactions(items, { memberKey, accountId }) {
  const counts = new Map();
  return items.map((item) => {
    const row = item?.transaction;
    if (!row || typeof row !== 'object') throw unexpected('transactions');
    const date = toSydneyDate(row.date);
    if (!date) throw unexpected('transaction date');
    const amount = money(row.amount, 'transaction amount');
    const parts = [accountId, date, amount.toFixed(4), clean(row.descr)];
    const key = JSON.stringify(parts);
    const nth = (counts.get(key) || 0) + 1;
    counts.set(key, nth);
    return {
      id: stableId(memberKey, [...parts, nth]), account_id: accountId, date, amount, description: clean(row.descr),
      merchant: item.thirdparty_name || null, category: item.category_name || null,
    };
  });
}

const FACTORS = Object.freeze([
  'INCOME', 'PRODUCTIVE_SPEND', 'RELIABLE_PAYMENT_HISTORY', 'DISPOSABLE_INCOME', 'ADVERSE_SPEND',
  'MISSED_PAYMENT', 'LOAN_AMOUNT_AND_TYPE', 'CASH_SPEND', 'GOVERNMENT_RELIANCE',
]);

function within(value, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

/**
 * The Smart Score without the member's name. An override (such as too little
 * history) means there is no real score, so `score` is null and the code says why.
 */
function mapScore(json) {
  const raw = json?.score;
  if (!raw || typeof raw !== 'object') throw unexpected('score');
  const code = raw.OVERRIDE_SCORE ?? raw.OVERRIDE;
  const overridden = code !== null && code !== undefined && code !== '';
  const score = overridden ? null : within(raw.SCORE, 0, 1000);
  if (!overridden && score === null) throw unexpected('score');
  const scoreId = json.score_id;
  if (!/^[A-Za-z0-9-]{1,100}$/.test(String(scoreId ?? ''))) throw unexpected('score');
  const breakdown = json.score_breakdown || {};
  return {
    score_id: String(scoreId),
    score: score === null ? null : Math.round(score),
    grade: overridden ? null : within(raw.RISK_GRADE, 0, 10),
    override_code: overridden ? String(code).slice(0, 40) : null,
    factors: Object.fromEntries(FACTORS.map((name) => [name.toLowerCase(), within(breakdown[name], 0, 10)])),
  };
}

module.exports = {
  ...createMapping(PROVIDER, {
    accountId: ['account_id'], accountName: ['name'], institution: ['institution_name'], accountStatus: [], accountUpdatedAt: [],
    currency: [], balanceAmount: ['amount'], balanceAvailable: ['available'], balanceAsOf: [],
    transactionId: ['id'], transactionAccountId: ['account_id'], amount: ['amount'], direction: [], date: ['date'],
    description: ['description'], merchant: ['merchant'], category: ['category'], status: [],
  }),
  FACTORS, reportAccounts, accountTransactions, mapScore,
};
