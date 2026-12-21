'use strict';

// HEL-177: the generic /v1/:table handler must never widen a PATCH or DELETE
// to every row a user owns. Unparseable filters are rejected (400), writes
// need an id filter, and the CDR tables are read-only through this route.
// Every rejected request must fail before any SQL runs, so the user's other
// rows are untouched.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const router = require('../routes/api');
const pool = require('../db/pool');

const tableHandler = router.stack.find(({ route }) => route?.path === '/v1/:table').route.stack[0].handle;

async function call(request) {
  const response = { statusCode: 200, body: undefined };
  await tableHandler({ session: { userId: 7 }, query: {}, body: {}, ...request }, {
    status(code) { response.statusCode = code; return this; },
    json(body) { response.body = body; return this; },
  });
  return response;
}

function recordQueries(t, rows = [{ id: 1 }]) {
  const calls = [];
  t.mock.method(pool, 'query', async (sql, values) => { calls.push({ sql, values }); return { rows }; });
  return calls;
}

const badFilters = {
  'a not filter': 'id=not.eq.5',
  'an empty in filter': 'id=in.()',
  'a garbage filter': 'garbage',
  'an unknown operator': 'id=like.5',
  'an unsafe column name': 'id;drop=eq.5',
  'an is filter that is not null': 'id=is.true',
};

for (const method of ['GET', 'PATCH', 'DELETE']) {
  for (const [name, filter] of Object.entries(badFilters)) {
    test(`${method} with ${name} returns 400 and runs no SQL`, async (t) => {
      const calls = recordQueries(t);
      const res = await call({
        method,
        params: { table: 'debts' },
        query: { filter: ['id=eq.5', filter] },
        body: method === 'PATCH' ? { balance: 0 } : {},
      });
      assert.equal(res.statusCode, 400);
      assert.equal(calls.length, 0);
    });
  }
}

for (const method of ['PATCH', 'DELETE']) {
  test(`${method} without any filter is rejected`, async (t) => {
    const calls = recordQueries(t);
    const res = await call({ method, params: { table: 'debts' }, body: { balance: 0 } });
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  });

  test(`${method} with only a non-id filter is rejected`, async (t) => {
    const calls = recordQueries(t);
    const res = await call({ method, params: { table: 'debts' }, query: { filter: 'kind=eq.loan' }, body: { balance: 0 } });
    assert.equal(res.statusCode, 400);
    assert.equal(calls.length, 0);
  });
}

for (const table of ['transactions', 'linked_accounts']) {
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    test(`${method} on ${table} is forbidden`, async (t) => {
      const calls = recordQueries(t);
      const res = await call({ method, params: { table }, query: { filter: 'id=eq.5' }, body: { amount: 1 } });
      assert.equal(res.statusCode, 403);
      assert.equal(calls.length, 0);
    });
  }
}

test('GET on linked_accounts still works and stays owner-scoped', async (t) => {
  const calls = recordQueries(t);
  const res = await call({ method: 'GET', params: { table: 'linked_accounts' } });
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM linked_accounts WHERE user_id = \$1 ORDER BY/);
  assert.deepEqual(calls[0].values, [7]);
});

test('PATCH by id updates only that row with correctly numbered placeholders', async (t) => {
  const calls = recordQueries(t);
  const res = await call({
    method: 'PATCH', params: { table: 'debts' },
    query: { filter: ['id=eq.5', 'kind=eq.loan'] }, body: { balance: 10, label: 'Car' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /SET balance = \$2, label = \$3, updated_at = NOW\(\) WHERE user_id = \$1 AND id = \$4 AND kind = \$5 AND COALESCE\(source, 'manual'\) NOT IN \('connected'\) RETURNING/);
  assert.deepEqual(calls[0].values, [7, 10, 'Car', '5', 'loan']);
});

test('DELETE by id list deletes only those rows', async (t) => {
  const calls = recordQueries(t);
  const res = await call({ method: 'DELETE', params: { table: 'investments' }, query: { filter: 'id=in.(3,4)' } });
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sql, "DELETE FROM investments WHERE user_id = $1 AND id IN ($2, $3) AND COALESCE(source, 'manual') NOT IN ('connected')");
  assert.deepEqual(calls[0].values, [7, '3', '4']);
});

test('GET with valid filters keeps working (wealth page in-list, onboarding eq)', async (t) => {
  const calls = recordQueries(t);
  const res = await call({
    method: 'GET', params: { table: 'other_assets' },
    query: { filter: ['kind=in.(vehicle,metal)', 'label=eq.Ute', 'archived_at=is.null'] },
  });
  assert.equal(res.statusCode, 200);
  assert.match(calls[0].sql, /WHERE user_id = \$1 AND kind IN \(\$2, \$3\) AND label = \$4 AND archived_at IS NULL ORDER BY/);
  assert.deepEqual(calls[0].values, [7, 'vehicle', 'metal', 'Ute']);
});

// HEL-346: ids, owner and timestamps are set by the server, whatever the case
// the client sends them in.
const serverSet = { id: 99, ID: 99, user_id: 8, created_at: '2001-01-01', Created_At: '2001-01-01', updated_at: '2001-01-01' };

for (const table of ['cash_accounts', 'investments', 'properties', 'debts', 'super_accounts', 'incomes', 'other_assets']) {
  test(`POST on ${table} ignores columns the server sets`, async (t) => {
    const calls = recordQueries(t);
    const res = await call({ method: 'POST', params: { table }, body: { label: 'Car', ...serverSet } });
    assert.equal(res.statusCode, 200);
    assert.equal(calls[0].sql, `INSERT INTO ${table} (label, user_id) VALUES ($1, $2) RETURNING *`);
    assert.deepEqual(calls[0].values, ['Car', 7]);
  });
}

test('PATCH ignores columns the server sets', async (t) => {
  const calls = recordQueries(t);
  const res = await call({
    method: 'PATCH', params: { table: 'incomes' }, query: { filter: 'id=eq.5' }, body: { label: 'Salary', ...serverSet },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].sql, 'UPDATE incomes SET label = $2, updated_at = NOW() WHERE user_id = $1 AND id = $3 RETURNING *');
  assert.deepEqual(calls[0].values, [7, 'Salary', '5']);
});

test('PATCH with only server-set columns changes nothing', async (t) => {
  const calls = recordQueries(t);
  const res = await call({ method: 'PATCH', params: { table: 'debts' }, query: { filter: 'id=eq.5' }, body: serverSet });
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 0);
});
