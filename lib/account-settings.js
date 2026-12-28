'use strict';
// lib/account-settings.js — pure rules for the Accounts page (Figma page 22):
// who owns an account, and which accounts count in Spending. No I/O.
const { isProviderReference } = require('./account-preferences');

// Account owner: the member, their partner, or both.
const OWNER_VALUES = Object.freeze(['me', 'partner', 'shared']);

// "Account detail" on a bank account (Figma 145:4862).
const ACCOUNT_DETAILS = Object.freeze(['online_saver', 'bonus_saver', 'high_interest', 'term_deposit', 'everyday', 'offset']);

function validateOwner(value) {
  if (value === undefined || value === null || value === '') return { ok: true };
  return OWNER_VALUES.includes(value) ? { ok: true } : { ok: false, error: 'Owner must be me, partner or shared.' };
}

function validateAccountDetail(value) {
  if (value === undefined || value === null || value === '') return { ok: true };
  return ACCOUNT_DETAILS.includes(value) ? { ok: true } : { ok: false, error: 'Choose an account detail from the list.' };
}

/**
 * The key a transaction carries for its account (db/transactions.js:
 * provider reference, else 'cash:<id>' for a manual cash account).
 */
function spendingKeyFor(table, row) {
  if (!row) return null;
  if (isProviderReference(row.account_reference)) return String(row.account_reference);
  if (table === 'cash_accounts' && /^\d{1,18}$/.test(String(row.id))) return `cash:${row.id}`;
  return null;
}

/** A key the client may send for "Include in spending". */
function isSpendingKey(key) {
  return typeof key === 'string' && key.length <= 210 && /^[a-z][a-z0-9_-]*:[A-Za-z0-9_-]{1,200}$/.test(key);
}

function validateSpendingInput(body) {
  const data = body && typeof body === 'object' ? body : {};
  if (!isSpendingKey(data.account_key)) return { ok: false, error: 'Choose an account.' };
  if (typeof data.include !== 'boolean') return { ok: false, error: 'Include in spending must be true or false.' };
  return { ok: true, key: data.account_key, include: data.include };
}

/**
 * SQL that drops transactions of excluded accounts. `ref` is the expression
 * for the transaction's account key; `userParam` the user id placeholder.
 * Transactions with no account (NULL key) always stay.
 */
function spendingExclusionSql(ref, userParam = '$1') {
  return `AND NOT EXISTS (SELECT 1 FROM account_spending_exclusions sx
                           WHERE sx.user_id = ${userParam} AND sx.account_key = ${ref})`;
}

/** SQL for whether a transaction sits on one of the member's loans or cards. Same arguments as above. */
function onDebtSql(ref, userParam = '$1') {
  return `EXISTS (SELECT 1 FROM debts debt
                   WHERE debt.user_id = ${userParam} AND debt.account_reference = ${ref})`;
}

module.exports = {
  OWNER_VALUES,
  ACCOUNT_DETAILS,
  validateOwner,
  validateAccountDetail,
  spendingKeyFor,
  isSpendingKey,
  validateSpendingInput,
  spendingExclusionSql,
  onDebtSql,
};
