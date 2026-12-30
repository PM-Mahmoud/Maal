'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

test('Home shows month-to-date spend and ranks the three largest category overruns', async () => {
  const { homeBudgetSummary } = await import('../shared/home-budget.mjs');
  const today = new Date(2026, 10, 18);
  const transactions = [
    { id: 'housing', post_date: '2026-11-01', amount: -150, category_group: 'Housing' },
    { id: 'split', post_date: '2026-11-02', amount: -100, splits: [
      { amount: 55.75, category_group: 'Groceries' },
      { amount: 34.25, category_group: 'Shopping' },
      { amount: 10, hidden: true },
    ] },
    { id: 'entertainment', post_date: '2026-11-03', amount: -9, category_group: 'Entertainment' },
    { id: 'hidden', post_date: '2026-11-04', amount: -1000, hidden: true },
    { id: 'transfer', post_date: '2026-11-05', amount: -1000, relationship_type: 'internal_transfer' },
    { id: 'excluded', post_date: '2026-11-06', amount: -1000, category_group: 'Exclude this' },
    { id: 'last-month', post_date: '2026-10-17', amount: -1000, category_group: 'Housing' },
    { id: 'future', post_date: '2026-11-20', amount: -1000, category_group: 'Housing' },
  ];
  const budgets = [
    { category_group: null, monthly_amount: 200 },
    { category_group: 'Housing', monthly_amount: 100 },
    { category_group: 'Groceries', monthly_amount: 25 },
    { category_group: 'Shopping', monthly_amount: 20 },
    { category_group: 'Entertainment', monthly_amount: 8 },
  ];
  assert.deepEqual(homeBudgetSummary({ transactions, budgets, total: 200, excluded: ['Exclude this'], today }), {
    budget: 200,
    spent: 249,
    upcoming: 0,
    used: 249,
    overBudget: [
      { group: 'Housing', over: 50 },
      { group: 'Groceries', over: 30.75 },
      { group: 'Shopping', over: 14.25 },
    ],
  });
});

test('Home distinguishes no configured budget from a configured budget with no spending', async () => {
  const { homeBudgetSummary } = await import('../shared/home-budget.mjs');
  assert.equal(homeBudgetSummary({ transactions: [], budgets: [], total: 0 }), null);
  assert.deepEqual(homeBudgetSummary({ transactions: [], budgets: [], total: 250 }), {
    budget: 250, spent: 0, upcoming: 0, used: 0, overBudget: [],
  });
});

test('Home counts bills still due this month only when the member asks for them', async () => {
  const { homeBudgetSummary } = await import('../shared/home-budget.mjs');
  const input = {
    transactions: [{ post_date: '2026-11-02', amount: -100, category_group: 'Shopping' }],
    budgets: [{ category_group: null, monthly_amount: 250 }], total: 250, today: new Date(2026, 10, 18),
    recurring: [{ kind: 'bill', merchant: 'Power', cadence: 'monthly', averageAmount: 180.5, nextEstimate: '2026-11-25' }],
  };
  const on = homeBudgetSummary({ ...input, includeUpcoming: true });
  assert.deepEqual([on.spent, on.upcoming, on.used], [100, 180.5, 280.5]);
  assert.equal(homeBudgetSummary(input).used, 100);
});

test('Home tells "no budget set" apart from "couldn\'t load"', async () => {
  const { homeBudgetFrom } = await import('../shared/home-budget.mjs');
  const settings = { excluded_groups: [], include_upcoming: true };
  const none = { budgets: [], total: 0 };
  assert.deepEqual(homeBudgetFrom({ budgets: none, settings, transactions: [], recurring: null }), { budget: null, failed: false });
  const set = homeBudgetFrom({ budgets: { budgets: [], total: 500 }, settings, transactions: [], recurring: null });
  assert.deepEqual([set.failed, set.budget.budget], [false, 500]);
  for (const missing of ['budgets', 'settings', 'transactions']) {
    assert.deepEqual(homeBudgetFrom({ budgets: none, settings, transactions: [], [missing]: null }), { budget: null, failed: true }, missing);
  }
});
