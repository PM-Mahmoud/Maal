'use strict';
const assert = require('assert');
const { detectTransactionRelationships } = require('../services/transaction-relationships');
const rows = [
  { id: 1, description: 'TRANSFER TO SAVINGS', amount: -500, post_date: '2026-07-01', account_reference: 'a' },
  { id: 2, description: 'TRANSFER FROM EVERYDAY', amount: 500, post_date: '2026-07-01', account_reference: 'b' },
  { id: 3, description: 'CREDIT CARD PAYMENT', amount: -120, post_date: '2026-07-03', account_reference: 'a' },
  { id: 4, description: 'CARD REPAYMENT', amount: 120, post_date: '2026-07-04', account_reference: 'card' },
  { id: 5, description: 'CORNER MARKET', amount: -42, post_date: '2026-07-05', account_reference: 'a' },
  { id: 6, description: 'CORNER MARKET REFUND', amount: 42, post_date: '2026-07-20', account_reference: 'a' },
  { id: 7, description: 'HOTEL HOLD', amount: -200, post_date: '2026-07-21', account_reference: 'a' },
  { id: 8, description: 'HOTEL HOLD REVERSAL', amount: 200, post_date: '2026-07-22', account_reference: 'a' },
];
assert.deepStrictEqual(detectTransactionRelationships(rows).map((r) => r.type), ['internal_transfer', 'card_repayment', 'refund', 'reversal']);
assert.equal(detectTransactionRelationships([{ id: 10, description: 'TRANSFER', amount: -50, post_date: '2026-07-01', account_reference: 'a' }, { id: 11, description: 'TRANSFER', amount: 49, post_date: '2026-07-01', account_reference: 'b' }]).length, 0);
assert.equal(detectTransactionRelationships([{ id: 12, description: 'SHOP A', amount: -20, post_date: '2026-07-01' }, { id: 13, description: 'SHOP B', amount: 20, post_date: '2026-07-02' }]).length, 0);
assert.deepStrictEqual(detectTransactionRelationships([
  { id: 14, description: 'UBER', amount: -25, post_date: '2026-07-01', account_reference: 'a' },
  { id: 15, description: 'UBER REFUND', amount: 25, post_date: '2026-07-05', account_reference: 'a' },
  { id: 16, description: 'HOTEL', amount: -80, post_date: '2026-07-10', account_reference: 'a' },
  { id: 17, description: 'HOTEL REVERSAL', amount: 80, post_date: '2026-07-11', account_reference: 'a' },
]).map((r) => r.type), ['refund', 'reversal']);
function txn(id, amount, description, account_reference = 'a', post_date = '2026-07-01') {
  return { id, amount, description, account_reference, post_date };
}

// The nearest eligible row wins across relationship types and is consumed
// once. A transfer hint can span descriptions, including a card hint that
// takes priority over an internal transfer hint in the same pair.
assert.deepStrictEqual(detectTransactionRelationships([
  txn(1, -10, 'MARKET', 'a'),
  txn(2, -10, 'TRANSFER CREDIT', 'b'),
  txn(3, -10, 'OTHER', 'a'),
  txn(4, 10, 'CARD MARKET REFUND', 'a'),
  txn(5, 10, 'MARKET REFUND', 'a'),
]).map(({ type, transaction_ids }) => [type, transaction_ids]), [
  ['card_repayment', [2, 4]],
  ['refund', [1, 5]],
]);

// Check the exact tolerance, the reverse direction for reversals, and the
// inclusive date cutoffs.
assert.deepStrictEqual(detectTransactionRelationships([
  txn(1, '10', 'HOTEL', 'a', '2026-07-01'),
  txn(2, '-10.125', 'HOTEL VOID', 'a', '2026-07-15'),
  txn(3, -20, 'TRANSFER', 'a', '2026-07-01'),
  txn(4, 20, 'TRANSFER', 'b', '2026-07-05'),
  txn(5, -30, 'MARKET', 'a', '2026-07-01'),
  txn(6, 30, 'MARKET REFUND', 'a', '2026-09-29'),
  txn(7, 30, 'MARKET REFUND', 'a', '2026-09-30'),
], { amountTolerance: 0.125 }), [
  { type: 'reversal', confidence: 0.95, transaction_ids: [1, 2], days_apart: 14, amount: 10.125 },
  { type: 'refund', confidence: 0.8, transaction_ids: [5, 6], days_apart: 90, amount: 30 },
]);

// A full report of dense same-amount rows must still find the one eligible
// counterpart even though many more recent rows are on the excluded account.
const dense = [txn(1, -10, 'TRANSFER', 'b')];
for (let id = 2; id < 20000; id++) {
  dense.push(txn(id, id % 2 === 0 ? -10 : 10, id % 2 === 0 ? 'TRANSFER' : 'MARKET'));
}
assert.deepStrictEqual(detectTransactionRelationships(dense.map((row) => ({ ...row, account_reference: 'a' }))), []);
assert.deepStrictEqual(detectTransactionRelationships([...dense, txn(20000, 10, 'MARKET')])
  .map(({ transaction_ids }) => transaction_ids), [[1, 3]]);
// Money onto a loan or card is a repayment even when the paying account isn't connected.
const onDebt = (id, amount, description, day) => ({ ...txn(id, amount, description, 'loan', day), on_debt: true });
assert.deepStrictEqual(detectTransactionRelationships([
  onDebt(46, -30, 'EASYPAY', '2026-10-01'), onDebt(47, 30, 'EASYPAY', '2026-10-15'),
  onDebt(48, -20, 'SHOP', '2026-10-01'), onDebt(49, 20, 'SHOP REFUND', '2026-10-15'),
]).map((r) => r.type), ['card_repayment', 'refund']);
assert.deepStrictEqual(detectTransactionRelationships([
  onDebt(40, 30, 'EASYPAY INSTALMENT', '2026-10-02'),
  onDebt(41, -30, 'EASYPAY PURCHASE', '2026-06-01'),
  onDebt(42, 55, 'SHOP REFUND', '2026-10-03'),
  onDebt(43, 900, 'HOME LOAN REPAYMENT', '2026-10-05'),
  txn(44, -900, 'TRANSFER TO HOME LOAN', 'a', '2026-10-05'),
  txn(45, 30, 'WAGES', 'a', '2026-10-06'),
]).map((r) => [r.type, r.transaction_ids]), [['internal_transfer', [43, 44]], ['card_repayment', [40]]]);
console.log('✓ transaction relationships detect transfers, repayments, refunds, and reversals');
