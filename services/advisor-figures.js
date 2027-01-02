'use strict';
// services/advisor-figures.js: loads the spending, budget, holdings and bills that
// HelloMaal AI is told about (lib/advisor-snapshot.js turns them into lines).
// Spending uses the same rows, categories and exclusions as the Spending page.
// Every query filters by the session user. Covered by test/advisor-figures.test.js.

const { safeError } = require('../lib/safe-log');
const { isoDate } = require('../lib/invest-holdings');
const { autoCategorize } = require('../lib/transaction-categories');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** One calendar month (0-11) as { name, total, rows }. */
function monthOf(breakdown, year, month) {
  return {
    name: MONTHS[month] + ' ' + year,
    total: breakdown.reduce((sum, r) => sum + Math.round(r.amount * 100), 0) / 100,
    rows: breakdown.map(({ group, amount }) => ({ group, amount })),
  };
}

/** The member's transactions as Spending shows them: categorised, transfers marked, splits applied. */
async function spendingRows(userId) {
  const txns = require('../db/transactions');
  const { computeLearnedSuggestions } = require('./transaction-rules');
  const [rows, preferences, relationships] = await Promise.all([
    txns.getTransactionsWithCategory(userId, 2000, { spendingOnly: true }),
    txns.getLearnedCategoryPreferences(userId),
    txns.getRelationships(userId),
  ]);
  const learned = new Map(computeLearnedSuggestions(preferences, rows.filter((r) => !r.category_group))
    .map((s) => [String(s.transaction_id), s.category_group]));
  const effective = await require('../db/transaction-detail').getEffectiveTransactions(userId, rows.map((r) => ({
    ...r,
    post_date: isoDate(r.post_date),
    relationship_type: relationships.get(String(r.id))?.type,
  })));
  // Last, because the step above keeps only the categories a member saved.
  return effective.map((r) => ({
    ...r,
    category_group: r.category_group || learned.get(String(r.split_of ?? r.id)) || autoCategorize(r.description, r.amount, r.relationship_type)?.group,
  }));
}

async function loadSpending(userId, now = new Date()) {
  const budgetsDb = require('../db/budgets');
  const { normaliseSettings } = require('../lib/spending-settings');
  const { sydneyDay } = await import('../shared/ai-chats.mjs');
  const { categoryBreakdown, monthCumulative } = await import('../shared/spending-overview.mjs');
  const today = sydneyDay(now);
  const [year, month] = today.split('-').map(Number);
  const [rows, budgets, settings] = await Promise.all([
    spendingRows(userId), budgetsDb.listBudgets(userId), budgetsDb.getSettings(userId),
  ]);
  const excluded = normaliseSettings(settings).excluded_groups;
  const past = rows.filter((r) => r.post_date && r.post_date <= today);
  const monthly = (y, m) => monthOf(categoryBreakdown(past, y, m, excluded), y, m);
  const current = monthly(year, month - 1);
  const previous = month === 1 ? monthly(year - 1, 11) : monthly(year, month - 2);
  return { current, previous, budgets, compare: compareMonths(monthCumulative, past, today, excluded) };
}

/**
 * This month against last month, day by day, with what was spent by the same
 * day last month and any gap in the data that makes the comparison unfair.
 */
function compareMonths(monthCumulative, rows, today, excluded) {
  const [year, month, day] = today.split('-').map(Number);
  const now = new Date(year, month - 1, day);
  const last = new Date(year, month - 2, 1);
  const current = monthCumulative(rows, year, month - 1, excluded, now);
  const previous = monthCumulative(rows, last.getFullYear(), last.getMonth(), excluded, now);
  const days = rows.map((r) => r.post_date).sort();
  return {
    day,
    current: current.cumulative.filter((v) => v !== null),
    previous: previous.cumulative,
    previousByNow: previous.cumulative[Math.min(day, previous.days) - 1],
    gap: dataGap(days[0], days[days.length - 1], now, last),
  };
}

const QUIET_DAYS = 7;
const dayName = (d) => d.getDate() + ' ' + MONTHS[d.getMonth()];
const asDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

/** Why the comparison may be off: nothing recorded lately, or history that starts part way through last month. */
function dataGap(first, latest, now, lastMonth) {
  if (!first) return null;
  const quiet = Math.round((now - asDate(latest)) / 86400000);
  if (quiet > QUIET_DAYS) return 'No transactions since ' + dayName(asDate(latest)) + ', so this month may be low.';
  const start = asDate(first);
  if (start > new Date(lastMonth.getFullYear(), lastMonth.getMonth(), 3)) {
    return 'Your history starts on ' + dayName(start) + ', so last month may be low.';
  }
  return null;
}

const BILL_DAYS = 30;
// Shops, meals and travel repeat too, but nobody calls the weekly groceries a bill.
const NOT_BILLS = new Set(['Food & Dining', 'Auto & Transport', 'Shopping']);
const isHabit = (r) => r.source !== 'manual' && r.kind !== 'subscription' && NOT_BILLS.has(autoCategorize(r.merchant, -1)?.group);

/** Bills and subscriptions due from today for 30 days, soonest first, with what they cost in an average month. */
async function loadBills(userId, now = new Date()) {
  const { sydneyDay } = await import('../shared/ai-chats.mjs');
  const { projectItems, monthlyTotals, isoDay } = await import('../shared/recurring.mjs');
  const { recurring, incomplete } = await require('./member-reads').recurring(userId);
  if (incomplete) return undefined; // a cancelled bill could come back, or a typed-in one go missing
  const from = sydneyDay(now);
  const start = asDate(from);
  const to = isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + BILL_DAYS - 1)); // today is day 1
  const outgoing = recurring.filter((r) => r.kind !== 'income' && !isHabit(r));
  const items = projectItems(outgoing, from, to).map(({ date, merchant, amount, kind, cadence }) => ({ date, merchant, amount, kind, cadence }));
  return {
    days: BILL_DAYS,
    items,
    total: items.reduce((sum, i) => sum + Math.round(i.amount * 100), 0) / 100,
    monthly: monthlyTotals(outgoing).outgoing,
  };
}

/**
 * Spending, budget and holdings for the chat. A source that can't be read is
 * left out: the AI is told that missing data means "not added", never $0.
 */
async function loadFigures(userId, now = new Date()) {
  const optional = (label, load) => Promise.resolve().then(load)
    .catch((e) => { console.error(`[advisor] ${label} for the prompt failed:`, safeError(e)); return undefined; });
  const [spending, investments, bills] = await Promise.all([
    optional('spending', () => loadSpending(userId, now)),
    optional('holdings', () => require('../db/assets').listInvestments(userId)),
    optional('bills', () => loadBills(userId, now)),
  ]);
  return { spending, investments, bills };
}

module.exports = { loadFigures, loadSpending, loadBills, isHabit };
