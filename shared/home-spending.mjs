// shared/home-spending.mjs — what Home says about spending, from rows as
// GET /api/v1/transactions sends them or totals of them
// (shared/spending-totals.mjs). Pure. Tests: test/spending-answers-db.test.js.

import { monthSpending, monthToDateComparison } from "./home-accounts.mjs";
import { monthlyCashFlow } from "./spending-overview.mjs";
import { effectiveTransactions } from "./transaction-splits.mjs";
import { usualMonth } from "./usual-month.mjs";

/** Months of bars on the card, this one included. */
export const HOME_MONTHS = 6;

/**
 * This month so far, how it compares, and the last six months:
 * { total, usual: difference from a usual month by today or null when there is
 *   no full month yet, comparison: against this time last month,
 *   months: [{ key, year, month, expenses }] oldest first }
 */
export function homeSpending(rows, today = new Date(), excluded) {
  const year = today.getFullYear();
  const month = today.getMonth();
  const counted = effectiveTransactions(rows);
  return {
    total: monthSpending(rows, year, month, today, excluded).total,
    usual: usualMonth(counted, today, excluded)?.difference ?? null,
    comparison: monthToDateComparison(rows, today, excluded),
    months: monthlyCashFlow(counted, year, month, HOME_MONTHS, excluded)
      .map(({ key, year: y, month: m, expenses }) => ({ key, year: y, month: m, expenses })),
  };
}
