'use strict';

// Members may delete and change only transactions they entered themselves.
const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const quality = require('../services/data-quality');
const api = require('../routes/api');
const facts = require('../db/transaction-facts');
const { updateOwnTransaction } = require('../db/transactions');

const route = (path, method) => api.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
async function call(handler, req) {
  const out = { status: 200 };
  await handler(req, {
    status(code) { out.status = code; return this; },
    json(value) { out.data = value; },
  });
  return out;
}
const OWN_ONLY = /t\.basiq_id IS NULL\s+AND NOT EXISTS \(SELECT 1 FROM transaction_provider_details/;

// What these writes do to the stored facts: test/transaction-facts-db.test.js.
function factWrites(t) {
  t.mock.method(facts, 'writeWithFacts', async (userId, write) => { assert.equal(userId, 91); return write(pool); });
  t.mock.method(facts, 'lockFacts', async () => {});
  return t.mock.method(facts, 'refreshFacts', async (client, userId) => { assert.equal(userId, 91); await client.query('REFRESH'); });
}

test('bulk delete is scoped to the member and to their own entries', async (t) => {
  factWrites(t);
  const check = t.mock.method(quality, 'runDataQualityChecks', async () => {});
  const query = t.mock.method(pool, 'query', async () => ({ rowCount: 2, rows: [] }));
  const del = route('/v1/transactions/bulk-delete', 'post');

  assert.deepEqual(await call(del, { body: { ids: ['5', 6, '5'] }, session: { userId: 91 } }), { status: 200, data: { deleted: 2 } });
  const [sql, params] = query.mock.calls[0].arguments;
  assert.match(sql, /DELETE FROM transactions t\s+WHERE t\.user_id = \$1 AND t\.id = ANY\(\$2::bigint\[\]\)/);
  assert.match(sql, OWN_ONLY);
  assert.deepEqual(params, [91, ['5', '6']]);
  assert.equal(check.mock.callCount(), 1);
});

test('bulk delete refuses bad ids, too many ids, bank rows and signed-out callers', async (t) => {
  factWrites(t);
  t.mock.method(quality, 'runDataQualityChecks', async () => {});
  const query = t.mock.method(pool, 'query', async () => ({ rowCount: 0, rows: [] }));
  const del = route('/v1/transactions/bulk-delete', 'post');
  const session = { userId: 91 };
  assert.equal((await call(del, { body: { ids: ['5'] }, session: {} })).status, 401);
  for (const ids of [undefined, [], ['x'], ['5', null], Array.from({ length: 201 }, (_, i) => i + 1)]) {
    assert.equal((await call(del, { body: { ids }, session })).status, 400);
  }
  assert.equal(query.mock.callCount(), 0);
  assert.equal((await call(del, { body: { ids: ['5'] }, session })).status, 404);
});

function editFixture(t, { row = { amount: '-20.00' }, split = false } = {}) {
  const queries = [];
  factWrites(t);
  t.mock.method(pool, 'connect', async () => ({
    async query(sql, params) {
      queries.push({ sql, params });
      if (/FOR UPDATE/.test(sql)) return { rows: row ? [row] : [] };
      if (/FROM transaction_splits/.test(sql)) return { rows: split ? [{}] : [] };
      return { rows: [] };
    },
    release() {},
  }));
  return queries;
}

test('an own entry’s amount and date change, scoped to the member', async (t) => {
  const queries = editFixture(t);
  assert.deepEqual(await updateOwnTransaction(91, '5', { amount: -35.5, post_date: '2026-11-02' }), { ok: true });
  assert.match(queries[1].sql, /WHERE t\.id = \$1 AND t\.user_id = \$2/);
  assert.match(queries[1].sql, OWN_ONLY);
  const update = queries.find(({ sql }) => /^UPDATE transactions/.test(sql));
  assert.match(update.sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(update.params, ['5', 91, -35.5, '2026-11-02']);
  assert.deepEqual(queries.slice(-2).map(({ sql }) => sql), ['REFRESH', 'COMMIT'], 'the facts change with it');
});

test('a bank or missing row is not changed, and a split blocks only an amount change', async (t) => {
  let queries = editFixture(t, { row: null });
  assert.deepEqual(await updateOwnTransaction(91, '5', { amount: 1 }), { error: 'not_found' });
  assert.equal(queries.at(-1).sql, 'ROLLBACK');
  t.mock.restoreAll();
  queries = editFixture(t, { split: true });
  assert.deepEqual(await updateOwnTransaction(91, '5', { amount: 1 }), { error: 'split' });
  assert.equal(queries.at(-1).sql, 'ROLLBACK');
  assert.deepEqual(await updateOwnTransaction(91, '5', { amount: -20, post_date: '2026-11-02' }), { ok: true });
});
