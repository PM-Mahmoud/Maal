'use strict';

const { autoCategorize } = require('./transaction-categories');

const NON_SPEND_GROUPS = new Set(['Transfers', 'Credit Card Payments', 'Savings & Investments']);

/** Money moved between the member's own accounts, not earned or spent. */
const isOwnTransfer = (row) => row.relationship_type === 'internal_transfer' || row.relationship_type === 'card_repayment';

/** Money in and out (both positive), leaving out moves between the member's own accounts. */
function moneyInAndOut(transactions) {
  let inCents = 0;
  let outCents = 0;
  for (const row of transactions || []) {
    const cents = Math.round(Number(row.amount) * 100);
    if (!cents || isOwnTransfer(row)) continue;
    if (cents > 0) inCents += cents;
    else outCents -= cents;
  }
  return { inflow: inCents / 100, outflow: outCents / 100 };
}

function calculateCashRunway(transactions, cash, statedMonthlyExpenses) {
  let spendingCents = 0;
  for (const row of transactions) {
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount >= 0) continue;
    if (isOwnTransfer(row)) continue;
    const group = row.category_group || autoCategorize(row.description, amount, row.relationship_type)?.group;
    if (!NON_SPEND_GROUPS.has(group)) spendingCents += Math.round(-amount * 100);
  }
  const fromTransactions = spendingCents > 0;
  const monthlyExpenses = fromTransactions ? spendingCents / 100 : Number(statedMonthlyExpenses);
  const balance = Number(cash);
  return {
    months: monthlyExpenses > 0 ? (Number.isFinite(balance) ? balance : 0) / monthlyExpenses : null,
    fromTransactions,
  };
}

module.exports = { isOwnTransfer, calculateCashRunway, moneyInAndOut, NON_SPEND_GROUPS };
