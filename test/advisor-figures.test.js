'use strict';
// services/advisor-figures.js: the spending, budget and holdings behind the AI's
// answers are the member's own, for the Sydney month, and never break a chat.

const assert = require('node:assert/strict');
const test = require('node:test');
const txns = require('../db/transactions');
const budgets = require('../db/budgets');
const assetsDb = require('../db/assets');
const detail = require('../db/transaction-detail');
const { loadFigures } = require('../services/advisor-figures');

const seen = [];
const own = (value) => async (userId) => { seen.push(userId); return value; };
const row = (id, day, amount, category_group, extra = {}) => { if (category_group) saved.set(id, category_group); return { id, post_date: new Date(2026, day[0] - 1, day[1]), amount, category_group, description: 'x' + id, ...extra }; };
// Like the real one, it reads the saved category again and drops any other.
const saved = new Map();
detail.getEffectiveTransactions = async (userId, rows) => { seen.push(userId); return rows.map((r) => ({ ...r, category_group: saved.get(r.id) ?? null })); };
txns.getLearnedCategoryPreferences = own([]);
txns.getRelationships = own(new Map([['10', { type: 'internal_transfer' }]]));
budgets.listBudgets = own([{ category_group: null, monthly_amount: '4000' }]);
budgets.getSettings = own(null);
assetsDb.listInvestments = own([{ name: 'VAS', value: '100' }]);

test('splits this month from last by the Sydney calendar and leaves transfers out', async () => {
  txns.getTransactionsWithCategory = own([
    row(1, [12, 1], '-50.10', 'Groceries'), row(2, [12, 2], '-20.20', 'Dining'), row(3, [12, 3], '-900', 'Transfers'),
    row(4, [12, 4], '3000', 'Income'), row(5, [11, 30], '-70', 'Groceries'), row(6, [12, 30], '-999', 'Dining'),
  ]);
  // 30 November in UTC, already 1 December in Sydney.
  const first = await loadFigures(7, new Date('2026-11-30T20:00:00Z'));
  assert.equal(first.spending.current.name, 'December 2026');
  assert.equal(first.spending.current.total, 50.1);
  const { spending, investments } = await loadFigures(7, new Date('2026-12-20T02:00:00Z'));
  assert.deepEqual(spending.current, { name: 'December 2026', total: 70.3, rows: [{ group: 'Groceries', amount: 50.1 }, { group: 'Dining', amount: 20.2 }] });
  assert.equal(spending.previous.total, 70);
  assert.equal(spending.budgets.length, 1);
  assert.equal(investments.length, 1);
  assert.deepEqual([...new Set(seen)], [7], 'every read is for the signed-in member');
});

test('a row nobody has categorised gets the same guess as the Spending page', async () => {
  txns.getTransactionsWithCategory = own([
    row(9, [12, 2], '-30', null, { description: 'Woolworths Surry Hills' }),
    row(10, [12, 2], '-500', null, { description: 'Transfer to Everyday' }),
    row(11, [12, 2], '-600', null, { description: 'Transfer Monthly Rent' }),
  ]);
  const { spending } = await loadFigures(7, new Date('2026-12-20T02:00:00Z'));
  assert.deepEqual(spending.current.rows, [{ group: 'Housing', amount: 600 }, { group: 'Food & Dining', amount: 30 }], 'rent by transfer counts, a move between own accounts does not');
});

test('January looks back to December of the year before', async () => {
  const { spending } = await loadFigures(7, new Date('2027-01-05T02:00:00Z'));
  assert.equal(spending.previous.name, 'December 2026');
});

test('a source that fails is left out instead of failing the chat', async () => {
  txns.getTransactionsWithCategory = async () => { throw new Error('down'); };
  const { spending, investments } = await loadFigures(7);
  assert.equal(spending, undefined);
  assert.equal(investments.length, 1);
});
