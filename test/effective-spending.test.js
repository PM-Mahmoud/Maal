'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const { getTransactionsBetween } = require('../db/briefs');
const { getCashFlowTransactions } = require('../db/transactions');
const { getEffectivePayments } = require('../db/transaction-detail');
const { buildWeeklyRecap } = require('../lib/weekly-recap');
const { buildDigestModel } = require('../lib/digest');
const { calculateCashRunway, moneyInAndOut } = require('../lib/spending-cashflow');
const { renderSaved } = require('../services/advisor-widgets');

const post_date = '2026-11-09';
const raw = [
  { id: '1', amount: '-70.00', category_group: 'Groceries', post_date },
  { id: '2', amount: '-50.00', category_group: 'Other', post_date },
  { id: '3', amount: '200.00', category_group: 'Income', post_date },
  { id: '4', amount: '-10.00', category_group: 'Transfers', post_date },
];
const details = [
  { transaction_id: '1', id: null, transaction_hidden: true },
  { transaction_id: '2', id: '21', position: 0, amount: '17.25', category_group: 'Groceries' },
  { transaction_id: '2', id: '22', position: 1, amount: '2.75', category_group: 'Eating Out' },
  { transaction_id: '2', id: '23', position: 2, amount: '30.00', category_group: 'Other', hidden: true },
  { transaction_id: '3', id: null, transaction_group: 'Income' },
  { transaction_id: '4', id: null, transaction_group: 'Transfers' },
];

function mockReads(t, transactions = raw, spendingDetails = details) {
  return t.mock.method(pool, 'query', async (sql, args) => {
    assert.match(sql, /WHERE t\.user_id = \$1/);
    assert.equal(args[0], 8);
    if (/AS ready/.test(sql)) return { rows: [{ ready: true }] };
    if (sql.includes('FROM transactions t') && sql.includes('transaction_splits s')) {
      assert.match(sql, /m\.user_id = \$1/);
      assert.match(sql, /c\.user_id = \$1/);
      assert.match(sql, /s\.user_id = \$1/);
      assert.deepEqual(args[1], transactions.map((row) => row.id));
      return { rows: spendingDetails };
    }
    return { rows: transactions };
  });
}

test('advisor cashflow and runway use visible split amounts', async (t) => {
  mockReads(t);
  const transactions = await getCashFlowTransactions(8);
  assert.deepEqual(transactions.map(({ id, amount }) => [id, Number(amount)]), [
    ['2:s1', -17.25], ['2:s2', -2.75], ['3', 200], ['4', -10],
  ]);
  const widget = renderSaved('cashflow_summary', null, { transactions });
  assert.deepEqual(widget.data.cards.map(({ value }) => value), ['$200', '$30', '+$170']);
  assert.deepEqual(calculateCashRunway(transactions, 200, 50), { months: 10, fromTransactions: true });
  assert.deepEqual(calculateCashRunway([], 200, 50), { months: 4, fromTransactions: false });
  assert.deepEqual(calculateCashRunway([], 200, null), { months: null, fromTransactions: false });
  const digest = buildDigestModel({
    snap: { cashBalance: 200.25 }, profile: { monthly_expenses: 50 }, transactions,
  });
  assert.equal(digest.runwayMonths, 10.01);
  assert.equal(digest.runwayFromTransactions, true);
});

test('the 30 and 90 day windows end today in Sydney, not on the database clock', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-22T22:00:00Z') }); // 9 am on 23 Dec in Sydney
  const query = mockReads(t);
  await getCashFlowTransactions(8, 90);
  const [sql, args] = query.mock.calls.find(({ arguments: [, params] }) => params.length === 3).arguments;
  assert.deepEqual(args, [8, 90, '2026-12-23']);
  assert.match(sql, /BETWEEN \$3::date - \(\$2::int - 1\) AND \$3::date/);
  assert.doesNotMatch(sql, /CURRENT_DATE/);
});

test('weekly recap leaves out accounts the member took out of spending', async (t) => {
  const query = t.mock.method(pool, 'query', async () => ({ rows: [] }));
  await getTransactionsBetween(8, '2026-11-02', '2026-11-15');
  const [sql, args] = query.mock.calls[0].arguments;
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM account_spending_exclusions sx\s+WHERE sx\.user_id = \$1/);
  assert.deepEqual(args, [8, '2026-11-02', '2026-11-15']);
});

test('score, runway and daily email rows leave out accounts taken out of spending, and still see their side of a transfer', async (t) => {
  const query = mockReads(t, [
    { id: '1', amount: '-100', description: 'Groceries', account_reference: 'everyday', post_date },
    // Matched with its other side when it was saved (test/transaction-facts-db.test.js).
    { id: '2', amount: '-9000', description: 'TFR SAVER', account_reference: 'everyday', post_date, relationship_type: 'internal_transfer' },
  ].map((row) => ({ category_group: 'Other', ...row })), [{ transaction_id: '1', id: null }, { transaction_id: '2', id: null }]);
  const rows = await getCashFlowTransactions(8);
  const [sql] = query.mock.calls.find(({ arguments: [, params] }) => params.length === 3).arguments;
  assert.match(sql, /NOT EXISTS \(SELECT 1 FROM account_spending_exclusions sx\s+WHERE sx\.user_id = \$1/);
  assert.match(sql, /sx\.account_key = COALESCE\(pd\.account_reference, ma\.cash_account_reference, 'cash:'/);
  // Hand-added accounts need their key too, or their transfers are never matched.
  assert.match(sql, /'cash:' \|\| ma\.cash_account_id::text\) AS account_reference/);
  assert.match(sql, /transaction_manual_accounts ma ON ma\.transaction_id = t\.id AND ma\.user_id = \$1/);
  assert.deepEqual(rows.map(({ id, relationship_type }) => [id, relationship_type]), [['1', undefined], ['2', 'internal_transfer']]);
  // HelloMaal AI's money in and out: the transfer isn't money out, though only one side is left.
  const widget = renderSaved('cashflow_summary', null, { transactions: rows });
  assert.deepEqual(widget.data.cards.map(({ value }) => value), ['$0', '$100', '−$100']);
  assert.deepEqual(moneyInAndOut(rows), { inflow: 0, outflow: 100 });
});

test('weekly recap uses split categories and counts only visible spending parts', async (t) => {
  mockReads(t);
  const now = new Date('2026-11-18T23:00:00Z');
  const transactions = await getTransactionsBetween(8, '2026-11-02', '2026-11-15');
  const { spending, cashFlow } = buildWeeklyRecap({ now, transactions });
  assert.equal(spending.total, 20);
  assert.equal(spending.count, 2);
  assert.deepEqual(spending.categories.map(({ group, amount }) => [group, amount]), [
    ['Groceries', 17.25], ['Eating Out', 2.75],
  ]);
  assert.equal(cashFlow.net, 180);
});

test('recurrence uses one payment per parent and only the visible amount', async (t) => {
  const payments = await getEffectivePayments(raw.map((row) => ({
    ...row, hidden: details.some((d) => d.transaction_id === row.id && d.transaction_hidden),
    splits: details.filter((d) => d.transaction_id === row.id && d.id),
  })));
  assert.deepEqual(payments.map(({ id, amount }) => [id, amount]), [
    ['2', -20], ['3', 200], ['4', -10],
  ]);
});

test('runway matches a transfer outside the reporting window and uses current spending categories', async (t) => {
  const rows = [
    { id: '1', amount: '-1000', description: 'Rent', category_group: 'Transfers', post_date },
    { id: '2', amount: '-9000', description: 'TFR SAVER', account_reference: 'everyday', post_date, relationship_type: 'internal_transfer' },
  ];
  mockReads(t, rows, [
    { transaction_id: '1', id: null, transaction_group: 'Housing' },
    { transaction_id: '2', id: null },
  ]);
  const effective = await getCashFlowTransactions(8);
  assert.deepEqual(effective.map((row) => row.id), ['1', '2']);
  assert.equal(effective[0].category_group, 'Housing');
  assert.equal(effective[1].relationship_type, 'internal_transfer');
  assert.deepEqual(calculateCashRunway(effective, 10000, 0), { months: 10, fromTransactions: true });
});
