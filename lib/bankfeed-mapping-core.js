'use strict';

// Builds the account/transaction mappers for one provider from a table of
// field-name aliases. Output is what the import path (db/bankfeed-import.js)
// expects, so it can persist it unchanged (money in dollars as Number,
// debits negative). Extra non-persisted fields (merchant, category) let the
// comparison script measure enrichment.

const {
  pick, toMoney, toSydneyDate, toIsoTimestamp, textOf, classifyAccount, accountKind,
} = require('./bankfeed-shared');

function createMapping(providerId, fields) {
  // The rest of the app knows a bank account by a reference of plain characters
  // (isProviderReference in lib/account-preferences.js), so encode any other id.
  const plain = (id) => (/^[A-Za-z0-9_-]+$/.test(id) ? id : Buffer.from(String(id)).toString('base64url'));
  const reference = (id) => (id === undefined || id === null || id === '' ? null : `${providerId}:${plain(id)}`);

  // Banks send a number with only its end showing, "xxxx xxxx 2563". Keep the
  // last four digits, and nothing when fewer than four are shown.
  const endingOf = (masked) => /(\d{4})$/.exec(String(masked ?? '').replace(/[\s-]/g, ''))?.[1] ?? null;

  function mapBalance(balance) {
    const raw = balance && typeof balance === 'object' ? balance : {};
    return {
      amount: toMoney(pick(raw, fields.balanceAmount)),
      available: toMoney(pick(raw, fields.balanceAvailable)),
      currency: String(pick(raw, fields.currency) || 'AUD').slice(0, 3).toUpperCase(),
      as_of: toIsoTimestamp(pick(raw, fields.balanceAsOf)),
    };
  }

  function mapAccount(account, balance = {}) {
    const id = pick(account, fields.accountId);
    if (!reference(id)) return null;
    const mapped = mapBalance(balance);
    const label = textOf(pick(account, fields.accountName)) || textOf(pick(account, fields.institution)) || 'Bank account';
    const status = String(pick(account, fields.accountStatus) || 'active').toLowerCase();
    const type = classifyAccount(account, mapped.amount);
    return {
      account_reference: reference(id),
      institution_name: (textOf(pick(account, fields.institution)) || label).slice(0, 200),
      institution_type: 'bank',
      account_type: type,
      account_kind: accountKind(account, type),
      label: label.slice(0, 200),
      account_ending: endingOf(pick(account, fields.maskedNumber)),
      balance: mapped.amount,
      currency: mapped.currency || String(pick(account, fields.currency) || 'AUD').slice(0, 3).toUpperCase(),
      status: /clos|inactive|disconnect/.test(status) ? 'disconnected' : 'active',
      observed_at: mapped.as_of || toIsoTimestamp(pick(account, fields.accountUpdatedAt)) || new Date().toISOString(),
      balance_as_of: mapped.as_of,
    };
  }

  function mapTransaction(transaction, fallbackAccountId) {
    const id = pick(transaction, fields.transactionId);
    if (id === undefined) return null;
    let amount = toMoney(pick(transaction, fields.amount));
    const direction = String(pick(transaction, fields.direction) || '').toLowerCase();
    if (/^(debit|dr|out|withdrawal)$/.test(direction)) amount = -Math.abs(amount);
    else if (/^(credit|cr|in|deposit)$/.test(direction)) amount = Math.abs(amount);
    const merchant = textOf(pick(transaction, fields.merchant));
    const detail = textOf(pick(transaction, fields.description));
    const category = textOf(pick(transaction, fields.category));
    const status = String(pick(transaction, fields.status) || 'posted').toLowerCase();
    return {
      provider_id: `${providerId}:${id}`,
      account_reference: reference(pick(transaction, fields.transactionAccountId) ?? fallbackAccountId),
      amount,
      post_date: toSydneyDate(pick(transaction, fields.date)),
      description: (merchant && detail && merchant !== detail ? `${merchant} — ${detail}` : merchant || detail).slice(0, 500),
      status: /pend/.test(status) ? 'pending' : 'posted',
      merchant: merchant || null,
      category: category || null,
    };
  }

  return { accountReference: reference, mapBalance, mapAccount, mapTransaction };
}

module.exports = { createMapping };
