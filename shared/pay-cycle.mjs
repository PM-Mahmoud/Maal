// shared/pay-cycle.mjs — pure maths for budgets that follow payday (HEL-405).
// No I/O: test/pay-cycle.test.js covers every function.
//
// A budget is always stored as a monthly amount. A pay cycle only changes the
// window it is measured over, so switching between weekly, fortnightly and
// monthly never changes what a member set. A fortnight is 12/26 of a month
// (26 in a year, not two a month) and a week 12/52.
//
// A cycle is { period, payday }: any one payday, "YYYY-MM-DD", past or coming.
// No cycle means the calendar month, as budgets worked before.

import { isoDay, occurrencesBetween, parseDay, rollForward, stepDate } from "./recurring.mjs";
import { DEFAULT_EXCLUDED_GROUPS, budgetRows, countsAsSpend, groupOf, txnDay } from "./spending-overview.mjs";
import { effectiveTransactions } from "./transaction-splits.mjs";

export const PAYS_PER_YEAR = Object.freeze({ weekly: 52, fortnightly: 26, monthly: 12 });
const BILLS_PER_YEAR = { ...PAYS_PER_YEAR, yearly: 1 };

const toCents = (v) => Math.round((Number(v) || 0) * 100);
const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
// Calendar days, since local midnights can be 23 or 25 hours apart.
const dayNumber = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;

/** A monthly amount as it is for one pay period, to the cent. */
export function perPay(monthly, period) {
  return Math.round((toCents(monthly) * 12) / PAYS_PER_YEAR[period]) / 100;
}

/** The monthly amount to store for an amount typed per pay period. */
export function monthlyFromPay(amount, period) {
  return Math.round((toCents(amount) * PAYS_PER_YEAR[period]) / 12) / 100;
}

/**
 * The pay period holding `today`: from payday to the day before the next one.
 * Returns { period, start, end, next_payday, days, day, days_left }. `day` is 1
 * on payday; `days_left` counts today.
 */
export function payPeriod(cycle, today = new Date()) {
  const now = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const period = cycle?.period ?? "monthly";
  const payday = cycle ? parseDay(cycle.payday) : new Date(now.getFullYear(), now.getMonth(), 1);
  let start;
  let next;
  if (period === "monthly") {
    // From the first of a month, each payday lands on its own day, or the last
    // day of a shorter month.
    const on = (offset) => stepDate(new Date(now.getFullYear(), now.getMonth() + offset - 1, 1), "monthly", payday.getDate());
    const passed = on(0) <= now;
    start = on(passed ? 0 : -1);
    next = on(passed ? 1 : 0);
  } else {
    const length = period === "weekly" ? 7 : 14;
    const since = dayNumber(now) - dayNumber(payday);
    start = addDays(now, -(((since % length) + length) % length));
    next = addDays(start, length);
  }
  const day = dayNumber(now) - dayNumber(start) + 1;
  const days = dayNumber(next) - dayNumber(start);
  return { period, start: isoDay(start), end: isoDay(addDays(next, -1)), next_payday: isoDay(next), days, day, days_left: days - day + 1 };
}

/** Spending by category between two days inclusive, largest first: [{ group, amount }]. */
export function spendBetween(transactions, from, to, excluded) {
  const by = new Map();
  for (const t of transactions || []) {
    const date = txnDay(t);
    if (!date || date < from || date > to || !countsAsSpend(t, excluded)) continue;
    by.set(groupOf(t), (by.get(groupOf(t)) || 0) - toCents(t.amount));
  }
  return [...by].map(([group, cents]) => ({ group, amount: cents / 100 }))
    .sort((a, b) => b.amount - a.amount || a.group.localeCompare(b.group));
}

/**
 * Bills still to come before the next payday, soonest first, and what to put
 * aside each pay to cover every bill over a year, yearly ones too.
 *
 * A bill due today, or earlier in this pay with no payment seen, is still to
 * come. A typed-in bill has no payment to check, so it counts through its due
 * day. A repayment on the member's own loan, or a bill in a category they don't
 * count, never becomes spending: it has `in_budget: false` and stays out of
 * `budget_to_come`.
 */
export function payBills(recurring, window, excluded = DEFAULT_EXCLUDED_GROUPS, today = new Date()) {
  const bills = (recurring || []).filter((r) => r.kind !== "income" && BILLS_PER_YEAR[r.cadence]);
  const amount = (r) => Math.abs(toCents(r.averageAmount ?? r.amount));
  const to_come = bills.flatMap((r) => {
    const since = r.source === "manual" ? isoDay(today) : window.start;
    const from = r.nextEstimate >= since ? r.nextEstimate : rollForward(r.nextEstimate, r.cadence, today, r.anchorDay);
    const in_budget = !r.loan_repayment && !excluded.includes(r.category_group);
    return occurrencesBetween(from, r.cadence, since, window.end, 60, r.anchorDay)
      .filter((date) => !r.startDate || date >= r.startDate)
      .map((date) => ({ date, name: r.merchant || "Recurring payment", amount: amount(r) / 100, in_budget }));
  }).sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount || a.name.localeCompare(b.name));
  return {
    to_come,
    total_to_come: sum(to_come, (b) => toCents(b.amount)) / 100,
    budget_to_come: sum(to_come.filter((b) => b.in_budget), (b) => toCents(b.amount)) / 100,
    each_pay: Math.round(sum(bills, (r) => (amount(r) * BILLS_PER_YEAR[r.cadence]) / PAYS_PER_YEAR[window.period])) / 100,
  };
}

/**
 * The budget for the pay period holding `today`. `budgets` and `total` are
 * monthly, as stored. `recurring` is null when the bills couldn't be read in
 * full: then `bills` and `safe_to_spend` are null, because a missing bill would
 * make the figure too high.
 *
 * `left` is the budget less what is spent. `safe_to_spend` also takes off the
 * bills still to come, and is never below 0: `short` is how far under it is.
 */
export function payBudget({ cycle = null, transactions, budgets, total, recurring = null, excluded, today = new Date() }) {
  const window = payPeriod(cycle, today);
  const spending = spendBetween(effectiveTransactions(transactions), window.start, isoDay(today), excluded);
  const spent = sum(spending, (row) => toCents(row.amount));
  const bills = recurring && payBills(recurring, window, excluded, today);
  const base = { ...window, spent: spent / 100, bills };
  if (!(Number(total) > 0)) {
    return { ...base, budget: null, left: null, safe_to_spend: null, short: null, safe_per_day: null, categories: [] };
  }

  const scaled = (budgets || []).map((b) => ({ ...b, monthly_amount: perPay(b.monthly_amount, window.period) }));
  // Without an overall budget, add up the amounts shown, so they agree to the cent.
  const budget = scaled.some((b) => b.category_group) && scaled.every((b) => b.category_group)
    ? sum(scaled, (b) => toCents(b.monthly_amount)) : toCents(perPay(total, window.period));
  const safe = bills && budget - spent - toCents(bills.budget_to_come);
  return {
    ...base,
    budget: budget / 100,
    left: (budget - spent) / 100,
    safe_to_spend: bills && Math.max(0, safe) / 100,
    short: bills && Math.max(0, -safe) / 100,
    // Rounded down, so spending it every day never goes over.
    safe_per_day: bills && Math.floor(Math.max(0, safe) / window.days_left) / 100,
    categories: budgetRows(spending, scaled),
  };
}
