/**
 * The Home budget card. Uses the same spending categories and budget rows as the
 * Budget page and, like it, counts bills still due this month (`recurring`) when
 * the member has "Include upcoming bills" on.
 */
import { budgetRows, categoryBreakdown, isoDay, txnDay, upcomingThisMonth } from './spending-overview.mjs';
import { effectiveTransactions } from './transaction-splits.mjs';

export function homeBudgetSummary({ transactions, budgets, total, excluded, recurring = [], includeUpcoming = false, today = new Date() }) {
  const budget = Number(total);
  if (!Number.isFinite(budget) || budget <= 0) return null;

  const through = isoDay(today);
  const effective = effectiveTransactions(transactions).filter((row) => {
    const date = txnDay(row);
    return date && date <= through;
  });
  const breakdown = categoryBreakdown(effective, today.getFullYear(), today.getMonth(), excluded);
  const spent = breakdown.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
  const overBudget = budgetRows(breakdown, budgets)
    .filter((row) => !row.rest && row.spent > row.budget)
    .map((row) => ({ group: row.group, over: Math.round((row.spent - row.budget) * 100) / 100 }))
    .sort((a, b) => b.over - a.over || a.group.localeCompare(b.group))
    .slice(0, 3);

  const upcoming = includeUpcoming ? upcomingThisMonth(recurring, today) : 0;
  const used = Math.round((spent + upcoming) * 100) / 100;
  return { budget, spent, upcoming, used, overBudget };
}

/**
 * The budget section of GET /api/v1/home, where a part that couldn't be read is
 * null. `failed` is only for that: no budget set is a null summary, so the card
 * offers to set one.
 */
export function homeBudgetFrom({ budgets, settings, transactions, recurring, today } = {}) {
  if (!budgets || !settings || !transactions) return { budget: null, failed: true };
  return {
    failed: false,
    budget: homeBudgetSummary({
      transactions, ...budgets, excluded: settings.excluded_groups,
      includeUpcoming: settings.include_upcoming, recurring: recurring ?? [], today,
    }),
  };
}
