'use strict';
// lib/account-closures.js: pure rules for "Mark as closed" (HEL-193). No I/O.
//
// Closing an account keeps its row, past balances, daily snapshots and
// transactions. It sets "Show in net worth" off, which every net worth total
// already honours (summarizeAssets, buildHomeAccounts and the daily snapshot
// capture), so net worth history up to and including the close date is
// untouched and the account counts as zero after it. The closed state itself
// lives in account_closures, so it is separate from a plain "hide".
const { NAME_COLUMNS, isProviderReference } = require('./account-preferences');

/** Returns { ok:true } or { ok:false, status, error } for a close/reopen target. */
function validateCloseTarget(table, id) {
  if (!Object.prototype.hasOwnProperty.call(NAME_COLUMNS, table)) {
    return { ok: false, status: 404, error: 'Not found' };
  }
  if (!/^\d{1,18}$/.test(String(id || ''))) {
    return { ok: false, status: 404, error: 'Account not found' };
  }
  return { ok: true };
}

// Table → the id prefix Home uses for the account (shared/home-accounts.mjs),
// so a closure key equals the account's Home id / history key.
const KEY_PREFIX = Object.freeze({
  cash_accounts: 'cash',
  investments: 'investment',
  super_accounts: 'super',
  properties: 'property',
  debts: 'debt',
  other_assets: 'other',
});

/**
 * The stable key for an account row, the same as its Home history key: the
 * provider reference when a provider import mirrors it (row ids change on
 * every import), otherwise '<kind>:<id>' (for example 'cash:7').
 */
function closureKey(table, row) {
  if (row && isProviderReference(row.account_reference)) return row.account_reference;
  if (!KEY_PREFIX[table]) throw new Error('Unsupported account table');
  return `${KEY_PREFIX[table]}:${row.id}`;
}

/** Today's date as YYYY-MM-DD on the same clock as the daily net worth snapshots. */
function closeDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** The API shape of one closure row. */
function closureView(row) {
  if (!row) return null;
  const closedOn = row.closed_on instanceof Date ? row.closed_on.toISOString().slice(0, 10) : String(row.closed_on).slice(0, 10);
  return { account_key: row.account_key, table: row.account_table, id: String(row.account_id), closed_on: closedOn };
}

module.exports = { KEY_PREFIX, validateCloseTarget, closureKey, closeDate, closureView };
