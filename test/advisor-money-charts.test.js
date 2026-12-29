'use strict';
// HEL-412: the figures behind HelloMaal AI's charts, bills and working steps.
const test = require('node:test');
const assert = require('node:assert/strict');
const txns = require('../db/transactions');
const budgets = require('../db/budgets');
const assetsDb = require('../db/assets');
const detail = require('../db/transaction-detail');
const recurring = require('../services/recurring');
const { loadFigures, loadBills } = require('../services/advisor-figures');
const { buildWidgets, needsFigures } = require('../services/advisor-widgets');
const { spendingLines, billLines, readSummary } = require('../lib/advisor-snapshot');
const { costOf, report } = require('../scripts/compare-advisor');

const own = (value) => async () => value;
detail.getEffectiveTransactions = async (userId, rows) => rows.map((r) => ({ ...r }));
txns.getLearnedCategoryPreferences = own([]);
txns.getRelationships = own(new Map());
budgets.listBudgets = own([]);
budgets.getSettings = own(null);
assetsDb.listInvestments = own([]);
recurring.loadRecurring = own({ recurring: [] });
let id = 0;
const row = (month, day, amount) => ({ id: ++id, post_date: new Date(2026, month - 1, day), amount: String(amount), category_group: 'Groceries', description: 'x' });
const spendingFor = async (rows, now) => { txns.getTransactionsWithCategory = own(rows); return (await loadFigures(7, new Date(now))).spending; };
const one = (source, ctx) => buildWidgets([{ source }], ctx)[0];

test('compares by the same day of last month, from strings, and the chart says so', async () => {
  const spending = await spendingFor([row(11, 1, -100.5), row(11, 10, -50), row(11, 25, -400), row(12, 2, -120.25), row(12, 9, -80)], '2026-12-10T02:00:00Z');
  const { compare } = spending;
  assert.equal(compare.day, 10);
  assert.equal(compare.current.length, 10);
  assert.equal(compare.current.at(-1), 200.25);
  assert.equal(compare.previousByNow, 150.5);
  assert.equal(compare.previous.at(-1), 550.5);
  assert.equal(compare.gap, null);
  const { type, data } = one('spending_compare', { spending });
  assert.equal(type, 'compare');
  assert.equal(data.figure, '$200');
  assert.equal(data.sub, '$49 more than November by day 10');
  assert.deepEqual(data.rows.map((r) => r['By day']), ['7', '10']);
  assert.match(spendingLines(spending).join('\n'), /By this day last month they had spent: \$151/);
});

test('the 31st is compared with the whole of a shorter month', async () => {
  const { compare } = await spendingFor([row(11, 30, -70), row(11, 1, -30), row(12, 31, -5)], '2026-12-31T02:00:00Z');
  assert.equal(compare.previousByNow, 100);
});

test('says when the data makes the comparison unfair', async () => {
  const quiet = await spendingFor([row(11, 1, -100), row(12, 1, -20)], '2026-12-20T02:00:00Z');
  assert.equal(quiet.compare.gap, 'No transactions since 1 December, so this month may be low.');
  assert.equal(one('spending_compare', { spending: quiet }).data.note, quiet.compare.gap);
  const late = await spendingFor([row(11, 18, -100), row(12, 19, -20)], '2026-12-20T02:00:00Z');
  assert.equal(late.compare.gap, 'Your history starts on 18 November, so last month may be low.');
});

test('no comparison without two months of spending', async () => {
  assert.equal(one('spending_compare', { spending: await spendingFor([row(12, 1, -20)], '2026-12-05T02:00:00Z') }), undefined);
});

test('cash runway falls in a straight line to nothing', () => {
  const { type, data } = one('cash_runway', { profile: { cash_savings: '12000', monthly_expenses: '4000' }, transactions: [], today: new Date(2026, 11, 10) });
  assert.equal(type, 'runway', "iPhone build 12 would show a 'line' as $0");
  assert.equal(data.figure, 'About 3 months');
  assert.equal(data.sub, '$12,000 at $4,000 a month, no income');
  assert.deepEqual(data.points, [12000, 8000, 4000, 0]);
  assert.deepEqual(data.labels, ['2026-12-10', '2027-01-10', '2027-02-10', '2027-03-10']);
  assert.ok(data.note, 'says it used the typed-in spending');
  // Part of a month at the end is drawn to the day, so the slope never changes.
  const part = one('cash_runway', { profile: { cash_savings: 5000, monthly_expenses: 2000 }, transactions: [], today: new Date('2026-12-31T20:00:00Z') }).data;
  assert.deepEqual(part.points, [5000, 3000, 1000, 0]);
  assert.deepEqual(part.labels, ['2027-01-01', '2027-02-01', '2027-03-01', '2027-03-16'], 'starts on the Sydney day');
  const long = one('cash_runway', { profile: { cash_savings: 1e6, monthly_expenses: 1000 }, transactions: [] }).data;
  assert.ok(long.points.at(-1) > 0, 'a long runway is cut off, not drawn to nothing');
  assert.equal(one('cash_runway', { profile: { cash_savings: 0 }, transactions: [] }), undefined);
});

test('holding shares come from the values as numbers', () => {
  const { data } = one('holdings_share', { investments: [{ name: 'A', value: '100' }, { name: 'B', value: '300' }] });
  assert.equal(data.figure, '75% in B');
  assert.deepEqual(data.bars.map((b) => [b.label, b.pct]), [['B', 75], ['A', 25]]);
});

test('bills cover the next 30 days, soonest first, without income or the weekly groceries', async () => {
  const item = (merchant, next, amount, extra = {}) => ({ merchant, amount, kind: 'bill', cadence: 'monthly', nextEstimate: next, ...extra });
  recurring.loadRecurring = async (userId) => { assert.equal(userId, 7); return { recurring: [item('Rent', '2026-12-20', 1900.1), item('Phone', '2026-12-12', 65.2), item('Pay', '2026-12-15', 5000, { kind: 'income' }), item('Woolworths', '2026-12-13', 142, { cadence: 'weekly', source: 'detected' })] }; };
  const bills = await loadBills(7, new Date('2026-12-10T02:00:00Z'));
  assert.deepEqual(bills.items.map((b) => b.merchant), ['Phone', 'Rent']);
  assert.equal(bills.total, 1965.3);
  const { data } = one('upcoming_bills', { bills });
  assert.equal(data.figure, '$1,965');
  assert.match(data.sub, /^2 regular payments/);
  assert.match(billLines(bills).join('\n'), /due in 30 days: \$1,965/);
  assert.deepEqual(billLines(null), []);
});

test('a bill due today is counted once, and unsure data shows no bills', async () => {
  const rent = { merchant: 'Rent', amount: 2000, kind: 'bill', cadence: 'monthly', nextEstimate: '2026-06-01' };
  recurring.loadRecurring = own({ recurring: [rent] });
  assert.equal((await loadBills(7, new Date('2026-06-01T02:00:00Z'))).total, 2000);
  recurring.loadRecurring = own({ recurring: [rent], incomplete: true });
  assert.equal(await loadBills(7), undefined);
});

test('only charts that need them load the extra figures', () => {
  assert.equal(needsFigures('spending_compare'), true);
  assert.equal(needsFigures('upcoming_bills'), true);
  assert.equal(needsFigures('cash_runway'), false);
  assert.equal(needsFigures('constructor'), false);
});

test('the working step says what was read', () => {
  assert.equal(readSummary({ transactions: [1, 2], investments: [1], goals: [] }), 'Read 2 transactions and 1 holding.');
  assert.equal(readSummary({}), '');
});

test('the comparison script prices each model separately and never guesses a price', () => {
  assert.equal(costOf([{ model: 'anthropic/claude-haiku-5-5', usage: { input_tokens: 1e5, output_tokens: 1e5 } }, { model: 'anthropic/claude-sonnet-5-6', usage: { input_tokens: 1e5, output_tokens: 1e5 } }]).toFixed(2), '1.26');
  assert.equal(costOf([{ model: 'other', usage: { input_tokens: 1 } }]), null);
  const side = (answer, cost, consulted) => ({ answer, cost, consulted, seconds: 1 });
  const { answers, key } = report([{ id: 'x', hard: true, question: 'Q?', alone: side('plain', 0.001, false), advised: side('deep', 0.02, true) }]);
  assert.doesNotMatch(answers, /Sonnet answer|with advisor/i);
  assert.match(key, /\| x \| hard \| A \| yes \|/);
});
