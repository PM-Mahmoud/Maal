// shared/usual-month.mjs — the member's usual month: the average running spend
// on each day of the last full months, to set this month against. Used by the
// Spending overview and Home, so both quote the same figure. No I/O, no DOM.
// Tests: test/usual-month.test.js.

import { monthCumulative, shiftMonth, txnDay } from "./spending-overview.mjs";

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {object[]} txns transactions as GET /api/v1/transactions returns them (splits already applied)
 * @param {string[]|undefined} excluded groups the member doesn't count as spending
 * @param {number} back how many full months to average (fewer when there are fewer)
 *
 * A month counts when the member's records began in its first week or earlier.
 * A month shorter than this one holds its last value.
 * Returns {
 *   months: how many months were averaged,
 *   cumulative: average running total, one entry per day of this month,
 *   current: this month's running total (null after today),
 *   spent: spent so far this month, toDate: usual spend by today,
 *   difference: spent - toDate (negative is under usual), total: a usual whole month }
 * or null when there is no full month yet.
 */
export function usualMonth(txns, today = new Date(), excluded, back = 3) {
  const year = today.getFullYear();
  const month = today.getMonth();
  let first = null;
  for (const t of txns || []) {
    const d = txnDay(t);
    if (d && (!first || d < first)) first = d;
  }
  if (!first) return null;
  const now = monthCumulative(txns, year, month, excluded, today);
  const past = [];
  for (let k = 1; k <= back; k++) {
    const ym = shiftMonth(year, month, k);
    const firstWeek = `${ym.year}-${String(ym.month + 1).padStart(2, "0")}-07`;
    if (first > firstWeek) break;
    past.push(monthCumulative(txns, ym.year, ym.month, excluded, today));
  }
  if (!past.length || past.every((m) => m.total === 0)) return null;
  const cumulative = now.cumulative.map((_, i) =>
    round2(past.reduce((sum, m) => sum + m.cumulative[Math.min(i, m.days - 1)], 0) / past.length));
  const toDate = cumulative[today.getDate() - 1];
  return {
    months: past.length,
    cumulative,
    current: now.cumulative,
    spent: now.total,
    toDate,
    difference: round2(now.total - toDate),
    total: round2(past.reduce((sum, m) => sum + m.total, 0) / past.length),
  };
}
