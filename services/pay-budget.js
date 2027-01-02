'use strict';
// services/pay-budget.js — GET /v1/budgets/pay-cycle: the member's budget for
// the pay period they are in, with the bills still to come before payday
// (HEL-405). The maths is shared/pay-cycle.mjs; every read below filters by
// user_id in its own SQL.

const { safeError } = require('../lib/safe-log');
const { isHabit } = require('./advisor-figures');
const { autoCategorize } = require('../lib/transaction-categories');
const { normaliseSettings, toBudget, totalMonthlyBudget } = require('../lib/spending-settings');

const defaultReads = {
  budgets: (userId) => require('../db/budgets').listBudgets(userId),
  settings: (userId) => require('../db/budgets').getSettings(userId),
  transactions: (userId, options) => require('./member-reads').transactions(userId, options),
  recurring: (userId) => require('./member-reads').recurring(userId),
};

async function loadPayBudget(userId, { now = new Date(), reads = defaultReads } = {}) {
  const { sydneyDay } = await import('../shared/ai-chats.mjs');
  const { parseDay } = await import('../shared/recurring.mjs');
  const { payBudget, payPeriod } = await import('../shared/pay-cycle.mjs');
  const today = parseDay(sydneyDay(now));
  const { pay_cycle: cycle, excluded_groups: excluded } = normaliseSettings(await reads.settings(userId));
  const [rows, transactions, bills] = await Promise.all([
    reads.budgets(userId),
    reads.transactions(userId, { from: payPeriod(cycle, today).start }),
    reads.recurring(userId).catch((e) => {
      console.error('[pay-budget] bills failed:', safeError(e));
      return { incomplete: true };
    }),
  ]);
  const budgets = rows.map(toBudget);
  return {
    pay_cycle: cycle,
    ...payBudget({
      cycle, transactions, budgets, total: totalMonthlyBudget(budgets), excluded, today,
      // Regular groceries, coffees and fares are everyday spending, not bills to hold money for.
      // A bill the member confirmed stays one.
      recurring: bills.incomplete ? null : bills.recurring.filter((r) => r.confirmed || !isHabit(r))
        .map((r) => ({ ...r, category_group: r.category_group || autoCategorize(r.merchant, -1)?.group })),
    }),
  };
}

module.exports = { loadPayBudget };
