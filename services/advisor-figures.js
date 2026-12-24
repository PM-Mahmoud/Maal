'use strict';
// services/advisor-figures.js: loads the spending, budget and holdings that
// HelloMaal AI is told about (lib/advisor-snapshot.js turns them into lines).
// Spending uses the same rows, categories and exclusions as the Spending page.
// Every query filters by the session user. Covered by test/advisor-figures.test.js.

const { safeError } = require('../lib/safe-log');
const { isoDate } = require('../lib/invest-holdings');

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
  const { autoCategorize } = require('../lib/transaction-categories');
  const { computeLearnedSuggestions } = require('./transaction-rules');
  const { detectTransactionRelationships, indexRelationships } = require('./transaction-relationships');
  const [rows, preferences] = await Promise.all([
    txns.getTransactionsWithCategory(userId, 2000, { spendingOnly: true }),
    txns.getLearnedCategoryPreferences(userId),
  ]);
  const learned = new Map(computeLearnedSuggestions(preferences, rows.filter((r) => !r.category_group))
    .map((s) => [String(s.transaction_id), s.category_group]));
  const relationships = indexRelationships(detectTransactionRelationships(rows));
  const effective = await require('../db/transaction-detail').getEffectiveTransactions(userId, rows.map((r) => ({
    ...r,
    post_date: isoDate(r.post_date),
    relationship_type: relationships.get(String(r.id))?.type,
  })));
  // Last, because the step above keeps only the categories a member saved.
  return effective.map((r) => ({
    ...r,
    category_group: r.category_group || learned.get(String(r.split_of ?? r.id)) || autoCategorize(r.description, r.amount)?.group,
  }));
}

async function loadSpending(userId, now = new Date()) {
  const budgetsDb = require('../db/budgets');
  const { normaliseSettings } = require('../lib/spending-settings');
  const { sydneyDay } = await import('../shared/ai-chats.mjs');
  const { categoryBreakdown } = await import('../shared/spending-overview.mjs');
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
  return { current, previous, budgets };
}

/**
 * Spending, budget and holdings for the chat. A source that can't be read is
 * left out: the AI is told that missing data means "not added", never $0.
 */
async function loadFigures(userId, now = new Date()) {
  const optional = (label, load) => Promise.resolve().then(load)
    .catch((e) => { console.error(`[advisor] ${label} for the prompt failed:`, safeError(e)); return undefined; });
  const [spending, investments] = await Promise.all([
    optional('spending', () => loadSpending(userId, now)),
    optional('holdings', () => require('../db/assets').listInvestments(userId)),
  ]);
  return { spending, investments };
}

module.exports = { loadFigures, loadSpending };
