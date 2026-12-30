'use strict';
const { normaliseMerchantIdentity } = require('./transaction-rules');

const DAY_MS = 86400000;
const CARD = /\b(credit card|card payment|cc payment|card repayment)\b/;
const TRANSFER = /\b(transfer|tfr|osko|payid|to savings|from savings)\b/;
const REVERSAL = /\b(reversal|reversed|void)\b/;
const MONEY_BACK = /\b(refund(ed)?|reversal|reversed|void|chargeback)\b/;
// The original rules test the two descriptions joined with a space, so a
// multiword hint can also straddle the join.
const JOINED_HINTS = [
  [/\bcredit$/, /^card\b/],
  [/\b(card|cc)$/, /^payment\b/],
  [/\bcard$/, /^repayment\b/],
  [/\b(to|from)$/, /^savings\b/],
];

function relationshipMerchant(description) {
  return normaliseMerchantIdentity(description.replace(/\b(refund|reversal|reversed|void)\b/g, ' '));
}

function lowerBound(rows, before) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(rows[mid].amount)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Each group indexes unmatched rows by magnitude. A tree node keeps the newest
// two rows from distinct accounts so a transfer lookup can exclude its own
// account even if the range contains thousands of rows from that account.
class CandidateIndex {
  constructor(rows) {
    this.rows = rows.sort((a, b) => a.amount - b.amount);
    this.size = 2 ** Math.ceil(Math.log2(rows.length));
    this.latest = new Array(2 * this.size).fill(null);
    this.alternate = new Array(this.latest.length).fill(null);
  }

  newest(a, b) {
    return !a || (b && b.order > a.order) ? b : a;
  }

  eligible(node, excludedAccount) {
    const row = this.latest[node];
    return row && row.account === excludedAccount ? this.alternate[node] : row;
  }

  set(position, row) {
    let node = this.size + position;
    this.latest[node] = row;
    while ((node >>= 1) > 0) {
      const left = 2 * node;
      const newest = this.newest(this.latest[left], this.latest[left + 1]);
      this.latest[node] = newest;
      this.alternate[node] = newest
        ? this.newest(this.eligible(left, newest.account), this.eligible(left + 1, newest.account))
        : null;
    }
  }

  find(amount, tolerance, excludedAccount) {
    // Compare actual differences (rather than rounded cent buckets or
    // amount +/- tolerance) to retain the original floating-point boundary.
    let lo = lowerBound(this.rows, (v) => amount * v === 0 || amount - v > tolerance);
    let hi = lowerBound(this.rows, (v) => !(v - amount > tolerance));
    let match = null;
    for (lo += this.size, hi += this.size; lo < hi; lo >>= 1, hi >>= 1) {
      if (lo & 1) match = this.newest(match, this.eligible(lo++, excludedAccount));
      if (hi & 1) match = this.newest(match, this.eligible(--hi, excludedAccount));
    }
    return match;
  }
}

function detectTransactionRelationships(transactions, options = {}) {
  const tolerance = options.amountTolerance ?? 0.01;
  const rows = [];
  for (const row of transactions || []) {
    // Neither same-account nor cross-account matches can use an unlinked row.
    if (!row.id || !row.post_date || !row.account_reference) continue;
    const signed = Number(row.amount);
    const time = +new Date(row.post_date);
    if (!signed || !Number.isFinite(signed) || !Number.isFinite(time)) continue;
    const text = String(row.description || '').toLowerCase();
    rows.push({
      id: row.id, time, text, amount: Math.abs(signed), sign: Math.sign(signed),
      account: row.account_reference, merchant: relationshipMerchant(text),
      movement: CARD.test(text) || TRANSFER.test(text), reversal: REVERSAL.test(text),
      debt: row.on_debt === true, loan: row.on_loan === true, slots: [],
    });
  }
  rows.sort((a, b) => a.time - b.time || Number(a.id) - Number(b.id));

  const groups = new Map();
  function key(...parts) { return JSON.stringify(parts); }
  function merchantKey(row, sign, reversalOnly = false) {
    return key(sign, row.account, row.merchant, reversalOnly);
  }
  function add(group, row) {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(row);
  }
  for (const [order, row] of rows.entries()) {
    row.order = order;
    add(key(row.sign, 'any'), row);
    if (row.movement) add(key(row.sign, 'hint'), row);
    for (const [i, [end]] of JOINED_HINTS.entries()) {
      if (end.test(row.text)) add(key(row.sign, i), row);
    }
    if (row.merchant) {
      add(merchantKey(row, row.sign), row);
      if (row.reversal) add(merchantKey(row, row.sign, true), row);
    }
  }

  const indexes = new Map();
  for (const [group, members] of groups) {
    const index = new CandidateIndex(members);
    indexes.set(group, index);
    index.rows.forEach((row, position) => row.slots.push({ index, position }));
  }

  // Only earlier, unmatched rows are active. Each row uses a constant number
  // of range queries and updates, even in a dense date/amount window:
  // O(n log n) time and O(n) space, without a lossy comparison cutoff.
  const relationships = [];
  const matched = new Set();
  for (const row of rows) {
    let match = null;
    function consider(group, days, excludedAccount) {
      const candidate = indexes.get(group)?.find(row.amount, tolerance, excludedAccount);
      if (candidate && (!match || candidate.order > match.order)
          && row.time - candidate.time <= days * DAY_MS) match = candidate;
    }
    const opposite = -row.sign;
    consider(key(opposite, row.movement ? 'any' : 'hint'), 3, row.account);
    if (!row.movement) {
      for (const [i, [, start]] of JOINED_HINTS.entries()) {
        if (start.test(row.text)) consider(key(opposite, i), 3, row.account);
      }
    }
    if (row.merchant) {
      if (row.sign > 0) consider(merchantKey(row, opposite), 90);
      else consider(merchantKey(row, opposite, !row.reversal), 14);
    }

    if (!match) {
      for (const { index, position } of row.slots) index.set(position, row);
      continue;
    }

    const gap = (row.time - match.time) / DAY_MS;
    const text = `${match.text} ${row.text}`;
    let type;
    if (match.account !== row.account) type = CARD.test(text) ? 'card_repayment' : 'internal_transfer';
    // An instalment can look like the purchase it pays for, so a refund has to say it is one.
    else if (row.debt && row.sign > 0 && !MONEY_BACK.test(text)) type = 'card_repayment';
    else type = gap <= 14 && (match.reversal || row.reversal) ? 'reversal' : 'refund';
    const [paid, received] = row.sign < 0 ? [row, match] : [match, row];
    for (const { index, position } of match.slots) index.set(position, null);
    matched.add(match).add(row);
    relationships.push({ type, confidence: type === 'refund' && gap > 14 ? 0.8 : 0.95,
      transaction_ids: [match.id, row.id], days_apart: gap, amount: row.amount,
      ...(type === 'internal_transfer' && received.loan && !paid.debt && { loan_payment_id: paid.id }) });
  }
  // Money paid onto a loan or card is a repayment even when the account it came
  // from isn't connected, so it is never income.
  for (const row of rows) {
    if (!row.debt || row.sign < 0 || matched.has(row) || MONEY_BACK.test(row.text)) continue;
    relationships.push({ type: 'card_repayment', confidence: 0.9,
      transaction_ids: [row.id], days_apart: 0, amount: row.amount });
  }
  return relationships;
}

function indexRelationships(items) { const map = new Map(); for (const x of items || []) for (const id of x.transaction_ids) map.set(String(id), x); return map; }
module.exports = { detectTransactionRelationships, indexRelationships };
