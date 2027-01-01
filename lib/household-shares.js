'use strict';
// lib/household-shares.js: what one member's accounts look like to the people
// in their household, and the household total (HEL-406). Pure, no I/O.
//
// The total holds only accounts their owners chose to share, for everyone who
// looks. A viewer's own private accounts are left out too: otherwise two people
// comparing totals would learn that one of them keeps something private.

const { NAME_COLUMNS, isProviderReference } = require('./account-preferences');
const { summarizeAssets, wealthTotalsFromSummary } = require('../db/assets');

// account table → [kind shown to people, the list summarizeAssets() takes]
const ACCOUNT_TABLES = Object.freeze({
  cash_accounts: ['cash', 'cashAccounts'],
  investments: ['investment', 'investments'],
  properties: ['property', 'properties'],
  debts: ['debt', 'debts'],
  super_accounts: ['super', 'superAccounts'],
  other_assets: ['other', 'otherAssets'],
});
// The table also allows 'transactions'; it joins this list when a screen can show them.
const LEVELS = Object.freeze(['private', 'balance']);

// Everyone in a household, the payer included. Two while sharing is open to
// partners only; six when it opens to families (Mahmoud, 2 Jan 2027).
const PEOPLE_LIMIT = 2;

/**
 * Accounts read from a bank or broker can't be shared yet, only ones the member
 * typed ('backfill' is an amount typed before accounts existed).
 */
function isShareable(row) {
  return ['manual', 'backfill', null, undefined].includes(row.source) && !isProviderReference(row.account_reference);
}

/** Checks one sharing choice. Throws 'Invalid …', which the API answers with a 400. */
function normalizeShare(table, accountId, input = {}) {
  if (!Object.hasOwn(ACCOUNT_TABLES, table)) throw new Error('Invalid account type.');
  if (!/^[1-9]\d{0,17}$/.test(String(accountId))) throw new Error('Invalid account id.');
  if (!LEVELS.includes(input.level)) throw new Error('Invalid sharing level.');
  const sameAs = input.sameAs === undefined || input.sameAs === null ? null : String(input.sameAs);
  if (sameAs !== null && !/^[1-9]\d{0,17}$/.test(sameAs)) throw new Error('Invalid joint account.');
  return { table, accountId: String(accountId), level: input.level, sameAs: input.level === 'private' ? null : sameAs };
}

const money = (value) => Number(value) || 0;

/** The only account fields another person gets. Nothing else on the row leaves here. */
function accountView(table, row) {
  const debt = table === 'debts';
  const value = money(table === 'cash_accounts' || table === 'super_accounts' || debt ? row.balance : row.value);
  const mortgage = table === 'properties' ? money(row.mortgage_balance) : 0;
  return {
    kind: ACCOUNT_TABLES[table][0],
    name: row[NAME_COLUMNS[table]],
    institution: row.institution || row.fund_name || null,
    balance: debt ? -value : value - mortgage,
    ...(table === 'properties' ? { value, mortgage } : {}),
  };
}

/**
 * The household's shared accounts and total.
 * shares: [{ id, user_id, name, account_table, account_id, same_as_account, account }], where
 * `account` is the whole account row, read fresh.
 */
function householdWealth(shares, viewerId) {
  // An account its owner hid from net worth counts nowhere, here included.
  const live = shares.filter((s) => isShareable(s.account) && s.account.include_in_net_worth !== false);
  const key = (s, id) => `${s.account_table}:${id}`;
  const shown = new Set(live.map((s) => key(s, s.account_id)));
  const counted = live.filter((s) => s.same_as_account === null || !shown.has(key(s, s.same_as_account)));

  const lists = {};
  for (const s of counted) (lists[ACCOUNT_TABLES[s.account_table][1]] ||= []).push(s.account);
  const { assetTotal, liabilityTotal, netWorth } = wealthTotalsFromSummary(summarizeAssets(lists));

  return {
    accounts: counted.map((s) => ({
      shareId: String(s.id),
      ...accountView(s.account_table, s.account),
      people: [s, ...live.filter((other) => key(other, other.same_as_account) === key(s, s.account_id))]
        .map((p) => ({ userId: String(p.user_id), name: p.name || null, you: String(p.user_id) === String(viewerId) })),
    })),
    totals: { assets: assetTotal, debts: liabilityTotal, netWorth },
  };
}

module.exports = { ACCOUNT_TABLES, LEVELS, PEOPLE_LIMIT, isShareable, normalizeShare, accountView, householdWealth };
