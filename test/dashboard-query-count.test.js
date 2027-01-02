'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const pool = require('../db/pool');
const assets = require('../db/assets');
const { beginRequest, instrumentClient } = require('../db/query-metrics');

test('batched asset totals and exclusions match the previous seven owner-scoped reads', async (t) => {
  const rows = [
    { key: 'cashAccounts', accounts: [{ balance: '22.10' }, { balance: '200', include_in_net_worth: false }] },
    { key: 'investments', accounts: [{ value: '200' }] },
    { key: 'properties', accounts: [{ value: '200000', mortgage_balance: '90000' }] },
    { key: 'debts', accounts: [{ balance: '800' }] },
    { key: 'superAccounts', accounts: [{ balance: '500' }] },
    { key: 'incomes', accounts: [{ annual_amount: '96000' }] },
    { key: 'otherAssets', accounts: [] },
  ];
  const tables = ['cash_accounts', 'investments', 'properties', 'debts', 'super_accounts', 'incomes', 'other_assets'];
  const query = t.mock.method(pool, 'query', async (sql, args) => {
    assert.deepEqual(args, [42]);
    if (sql.includes('UNION ALL')) {
      assert.equal(sql.match(/t\.user_id = \$1/g).length, tables.length);
      return { rows };
    }
    const i = tables.indexOf(sql.match(/FROM (\w+) WHERE user_id = \$1/)[1]);
    assert.ok(i >= 0);
    return { rows: rows[i].accounts };
  });
  const oldReads = ['listCashAccounts', 'listInvestments', 'listProperties', 'listDebts', 'listSuperAccounts', 'listIncomes', 'listOtherAssets'];
  const oldRows = await Promise.all(oldReads.map((read) => assets[read](42)));
  const expected = assets.summarizeAssets(Object.fromEntries(rows.map(({ key }, i) => [key, oldRows[i]])));
  assert.equal(query.mock.callCount(), 7);
  assert.deepEqual(await assets.getLegacyAssetSummary(42), expected);
  assert.equal(query.mock.callCount(), 8);
});

test('recurring manual query overlaps transaction loading and preserves the merge', async (t) => {
  const transactions = require('../db/transactions');
  const recurringDb = require('../db/recurring-items');
  const transactionDetail = require('../db/transaction-detail');
  const { mergeRecurring } = await import('../shared/recurring.mjs');
  const manualRows = [{
    id: '1', name: 'Fixture bill', kind: 'expense', status: 'active', amount: '9',
    frequency: 'monthly', next_date: '2026-12-05',
  }];
  let started = false;
  t.mock.method(recurringDb, 'listRecurringItems', async (id) => {
    assert.equal(id, 42);
    started = true;
    return manualRows;
  });
  t.mock.method(recurringDb, 'listCancellations', async (id) => {
    assert.equal(id, 42);
    return [];
  });
  t.mock.method(transactions, 'getTransactionsWithCategory', async (id, limit) => {
    assert.equal(id, 42);
    assert.equal(limit, 2000);
    assert.equal(started, true);
    return [{ id: 'fixture' }];
  });
  t.mock.method(transactions, 'withRelationships', async (id, rows) => { assert.equal(id, 42); return rows; });
  t.mock.method(transactionDetail, 'getEffectivePayments', async (id, rows) => {
    assert.equal(id, 42);
    assert.deepEqual(rows, [{ id: 'fixture' }]);
    return [];
  });
  const handler = require('../routes/api').stack.find((layer) => layer.route?.path === '/v1/transactions/recurring').route.stack[0].handle;
  await handler({ session: { userId: 42 } }, {
    json(body) { assert.deepEqual(body, { recurring: mergeRecurring([], manualRows), cancelled: [] }); },
    status(code) { assert.fail(`unexpected status ${code}`); },
  });
});

test('query metrics track the request count and overlap without SQL, values, or URLs', async (t) => {
  const log = t.mock.method(console, 'info', () => {});
  class Client {
    async query(sql, params) { return { sql, params }; }
  }
  const client = new (instrumentClient(Client))();
  const response = new EventEmitter();
  await beginRequest({ method: 'GET', route: { path: '/fixture/:id' }, url: '/fixture/123' }, response, async () => {
    await Promise.all([client.query('SELECT one', ['private value']), client.query('SELECT two')]);
    await client.query('SELECT three');
    response.emit('finish');
  }, { log: true });
  const [[event, body]] = log.mock.calls.map((call) => call.arguments);
  const metrics = JSON.parse(body);
  assert.equal(event, '[db-metrics]');
  assert.equal(metrics.count, 3);
  assert.equal(metrics.peakInFlight, 2);
  assert.equal(metrics.waits, 2, 'two statements side by side are one wait');
  assert.equal(metrics.route, '/fixture/:id');
  assert.ok(metrics.queryMs >= 0 && metrics.requestMs >= 0);
  assert.doesNotMatch(body, /SELECT|private value|123/);
});

test('getExtras groups many tags and splits per transaction in linear time', async (t) => {
  const { pool } = require('../db/auth');
  const { getExtras } = require('../db/transaction-detail');
  const count = 40000;
  const tagRows = Array.from({ length: count }, (_, i) => ({ transaction_id: '7', id: String(i), name: `t${i}`, color: null }));
  const splitRows = Array.from({ length: count }, (_, i) => ({ id: String(i), transaction_id: '7', position: i, amount: '1', category_group: 'g', category: 'c', hidden: false }));
  t.mock.method(pool, 'query', async (sql) => {
    for (const table of ['meta', 'tags', 'splits']) assert.match(sql, new RegExp(`FROM transaction_${table}`));
    return { rows: [{ part: 'meta', items: [] }, { part: 'tags', items: tagRows }, { part: 'splits', items: splitRows }] };
  });
  const started = Date.now();
  const extras = await getExtras(42, ['7']);
  const elapsed = Date.now() - started;
  assert.equal(extras.tags.get('7').length, count);
  assert.equal(extras.tags.get('7')[0].name, 't0');
  assert.equal(extras.tags.get('7')[count - 1].name, `t${count - 1}`);
  assert.equal(extras.splits.get('7').length, count);
  assert.ok(elapsed < 1000, `grouping took ${elapsed}ms`);
});

// HEL-170: GET /v1/score records today's score, reads its history and saves the
// calculation audit. Each is one statement, and none holds a transaction open.
const score = { score: 71.6, band: 'Strong', pillars: [{ key: 'savings', score: 80 }] };

test("today's score and its history take one owner-scoped statement", async (t) => {
  const { recordAndGetScoreSnapshots } = require('../db/score-snapshots');
  const { METHODOLOGY } = require('../lib/score-formula');
  const rows = [{ snap_date: '2026-12-29', score: '72' }];
  const query = t.mock.method(pool, 'query', async () => ({ rows }));
  assert.equal(await recordAndGetScoreSnapshots(42, score, 366), rows);
  assert.equal(query.mock.callCount(), 1);
  const [sql, args] = query.mock.calls[0].arguments;
  assert.match(sql, /WHERE user_id = \$1/);
  assert.match(sql, /Australia\/Perth/);
  assert.doesNotMatch(sql, /CURRENT_DATE/, 'the database day is UTC');
  assert.deepEqual(args, [42, 72, 'Strong', JSON.stringify([{ key: 'savings', score: 80, method: METHODOLOGY }]), 366]);
});

test('a calculation with no sources is one statement, with a second read only after a race', async (t) => {
  const { recordCalculation } = require('../db/financial-integrity');
  const calculation = { type: 'maal_score', version: '1', effectiveAt: '2026-12-29T00:00:00Z', inputs: {}, result: {} };
  t.mock.method(pool, 'connect', async () => assert.fail('no transaction is needed'));
  let answers = [[{ id: '7' }]];
  const query = t.mock.method(pool, 'query', async (sql, args) => {
    assert.match(sql, /user_id = \$1/);
    assert.equal(args[0], 42);
    return { rows: answers.shift() };
  });
  assert.equal(await recordCalculation(42, calculation), '7');
  assert.equal(query.mock.callCount(), 1);
  answers = [[], [{ id: '8' }]];
  assert.equal(await recordCalculation(42, calculation), '8');
  assert.equal(query.mock.callCount(), 3);
});

/** GET /v1/score for member 42 with these stand-ins for the two snapshot reads. */
async function getScore(t, { recordAndGet, get }) {
  const snapshots = require('../db/score-snapshots');
  t.mock.method(console, 'error', () => {});
  t.mock.method(require('../services/financial-health'), 'effectiveProfile', async (id) => {
    assert.equal(id, 42);
    return { effective: {
      age: 40, annual_income: 120000, monthly_expenses: 4000, cash_savings: 12000, super_balance: 100000,
      onboarding_data: { employment_status: 'full_time', financial_profile: { credit_card: false, bnpl: false, car_loan: false } },
    } };
  });
  t.mock.method(require('../services/calculation-lineage'), 'recordScoreMetric', async () => '1');
  const record = t.mock.method(snapshots, 'recordAndGetScoreSnapshots', recordAndGet);
  t.mock.method(snapshots, 'getScoreSnapshots', get);
  const handler = require('../routes/api').stack.find((layer) => layer.route?.path === '/v1/score').route.stack[0].handle;
  let body;
  await handler({ session: { userId: 42 } }, { json(value) { body = value; }, status(code) { assert.fail(`unexpected status ${code}`); } });
  assert.equal(record.mock.callCount(), 1);
  assert.equal(record.mock.calls[0].arguments[0], 42);
  assert.equal(record.mock.calls[0].arguments[2], 366);
  assert.equal(body.ok, true);
  assert.ok(Number.isFinite(body.score));
  return body;
}

const snapshotRow = (score) => ({
  snap_date: '2026-12-28', score, pillars: [{ key: 'savings', score: 80, method: require('../lib/score-formula').METHODOLOGY }],
});

test('the score takes its history from the statement that records today', async (t) => {
  const body = await getScore(t, {
    recordAndGet: async () => [snapshotRow(71)],
    get: async () => assert.fail('no second read is needed'),
  });
  assert.deepEqual(body.history, [{ value: 71, at: '2026-12-28', parts: { savings: 80 } }]);
});

test('the score still loads with its history when recording today fails', async (t) => {
  const body = await getScore(t, {
    recordAndGet: async () => { throw new Error('write failed'); },
    get: async (id, days) => { assert.deepEqual([id, days], [42, 366]); return [snapshotRow(70)]; },
  });
  assert.deepEqual(body.history, [{ value: 70, at: '2026-12-28', parts: { savings: 80 } }]);
});
