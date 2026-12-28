const { isValidNumber, parsePostingDate } = require('./data-quality');
const { toId } = require('./transaction-detail');

const MAX_MANUAL_CENTS = 10_000_000 * 100; // same limit as the Add transaction form

/** The latest day it is anywhere on Earth (UTC+14), so no member's "today" is refused. */
function latestToday(now = new Date()) {
  return new Date(now.getTime() + 14 * 3600000).toISOString().slice(0, 10);
}

/**
 * Validate a member's change to a transaction they entered:
 * { amount?: signed dollars, post_date?: YYYY-MM-DD } → { patch } or { error }.
 */
function validateManualEdit(body, now = new Date()) {
  const b = body && typeof body === 'object' ? body : {};
  const patch = {};
  if (b.amount !== undefined) {
    const amount = typeof b.amount === 'number' ? b.amount : NaN;
    const cents = Math.round(amount * 100);
    if (!Number.isFinite(amount) || cents === 0) return { error: 'Enter an amount above $0.00.' };
    if (Math.abs(cents) > MAX_MANUAL_CENTS) return { error: 'That amount is too large for a single transaction.' };
    patch.amount = cents / 100;
  }
  if (b.post_date !== undefined) {
    if (!parsePostingDate(b.post_date)) return { error: 'Choose a valid date.' };
    if (b.post_date > latestToday(now)) return { error: 'The date can’t be in the future.' };
    patch.post_date = b.post_date;
  }
  if (!Object.keys(patch).length) return { error: 'Nothing to update.' };
  return { patch };
}

function normalizeImportedTransaction(input, now = new Date()) {
  const row = input && typeof input === 'object' ? input : {};
  const postDate = row.post_date || row.occurred_on;
  if (!parsePostingDate(postDate)) throw new Error('Transaction date must be a valid YYYY-MM-DD date');
  if (postDate > latestToday(now)) throw new Error('Transaction date can’t be in the future');
  if (!isValidNumber(row.amount)) throw new Error('Transaction amount is missing or invalid');
  const description = String(row.description || '').trim();
  if (!description) throw new Error('Transaction description is required');
  return {
    description: description.slice(0, 500),
    amount: Number(row.amount),
    status: row.status ? String(row.status).slice(0, 40) : null,
    post_date: postDate,
  };
}

function normalizeManualCashAccountId(value) {
  if (value == null) return null;
  const validType = typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value));
  const id = validType ? toId(value) : null;
  if (!id) throw new Error('Choose a valid cash account.');
  return id;
}

module.exports = { latestToday, validateManualEdit, normalizeImportedTransaction, normalizeManualCashAccountId };
