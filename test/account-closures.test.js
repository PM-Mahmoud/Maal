'use strict';
// HEL-193: Mark as closed and keep history (server half).

const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const api = require('../routes/api');
const { validateCloseTarget, closureKey, closeDate, closureView } = require('../lib/account-closures');
const { summarizeAssets } = require('../db/assets');

function routeHandler(path, method) {
  const layer = api.stack.find(({ route }) => route?.path === path && route.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${path} is registered`);
  return layer.route.stack[layer.route.stack.length - 1].handle;
}
const closeHandler = routeHandler('/v1/account-closures/:table/:id/close', 'post');
const reopenHandler = routeHandler('/v1/account-closures/:table/:id/reopen', 'post');
const listHandler = routeHandler('/v1/account-closures', 'get');
const patchHandler = routeHandler('/v1/account-preferences/:table/:id', 'patch');

async function call(handler, { table = 'cash_accounts', id = '7', userId = 12, body = {} } = {}) {
  let status = 200;
  let data;
  await handler({ body, params: { table, id }, session: { userId } }, {
    status(code) { status = code; return this; },
    json(value) { data = value; },
  });
  return { status, data };
}

// A fake pg client. `respond(sql, values)` returns rows for a statement.
function fakeClient(respond) {
  const calls = [];
  return {
    calls,
    client: {
      async query(sql, values) {
        calls.push({ sql: String(sql), values });
        const rows = respond(String(sql), values) || [];
        return { rows, rowCount: rows.length };
      },
      release() {},
    },
  };
}

const sqlOf = (calls, re) => calls.filter((c) => re.test(c.sql));
const touchesSnapshots = (calls) => calls.some((c) => /net_worth_snapshots/.test(c.sql));

test('validation: only account tables and numeric ids', () => {
  assert.equal(validateCloseTarget('users', '1').status, 404);
  assert.equal(validateCloseTarget('linked_accounts', '1').status, 404);
  assert.equal(validateCloseTarget('transactions', '1').status, 404);
  assert.equal(validateCloseTarget('cash_accounts', 'abc').status, 404);
  assert.equal(validateCloseTarget('cash_accounts', '1; DROP').status, 404);
  assert.deepEqual(validateCloseTarget('debts', '42'), { ok: true });
});

test('closure keys match the Home account ids and provider references', () => {
  assert.equal(closureKey('cash_accounts', { id: 7 }), 'cash:7');
  assert.equal(closureKey('investments', { id: 3 }), 'investment:3');
  assert.equal(closureKey('super_accounts', { id: 4 }), 'super:4');
  assert.equal(closureKey('properties', { id: 5 }), 'property:5');
  assert.equal(closureKey('debts', { id: 6 }), 'debt:6');
  assert.equal(closureKey('other_assets', { id: 8 }), 'other:8');
  assert.equal(closureKey('cash_accounts', { id: 7, account_reference: 'bank:abc-1' }), 'bank:abc-1');
  // A manual reference like 'cash:9' is not a provider reference.
  assert.equal(closureKey('cash_accounts', { id: 7, account_reference: 'cash:9' }), 'cash:7');
});

test('close date uses the snapshot clock (Australia/Perth)', () => {
  assert.equal(closeDate(new Date('2026-12-17T15:59:00Z')), '2026-12-17');
  assert.equal(closeDate(new Date('2026-12-17T16:00:00Z')), '2026-12-18');
  assert.deepEqual(
    closureView({ account_key: 'cash:7', account_table: 'cash_accounts', account_id: '7', closed_on: new Date('2026-12-18T00:00:00Z') }),
    { account_key: 'cash:7', table: 'cash_accounts', id: '7', closed_on: '2026-12-18' }
  );
});

test('routes authenticate and validate before touching the database', async (t) => {
  t.mock.method(pool, 'connect', () => assert.fail('validation should run before SQL'));
  t.mock.method(pool, 'query', () => assert.fail('validation should run before SQL'));
  assert.equal((await call(closeHandler, { userId: null })).status, 401);
  assert.equal((await call(reopenHandler, { userId: null })).status, 401);
  assert.equal((await call(listHandler, { userId: null })).status, 401);
  assert.equal((await call(closeHandler, { table: 'transactions' })).status, 404);
  assert.equal((await call(closeHandler, { table: 'linked_accounts' })).status, 404);
  assert.equal((await call(reopenHandler, { id: '7 OR 1=1' })).status, 404);
});

test('close: scoped to the caller, turns net worth off, keeps history', async (t) => {
  const { client, calls } = fakeClient((sql) => {
    if (/^SELECT \* FROM cash_accounts/.test(sql)) return [{ id: 7, user_id: 12, balance: '2500.00', include_in_net_worth: true }];
    if (/INSERT INTO account_closures/.test(sql)) {
      return [{ account_key: 'cash:7', account_table: 'cash_accounts', account_id: '7', closed_on: '2026-12-18' }];
    }
    return [];
  });
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(closeHandler);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.closure, { account_key: 'cash:7', table: 'cash_accounts', id: '7', closed_on: '2026-12-18' });

  const lock = sqlOf(calls, /FOR UPDATE/)[0];
  assert.match(lock.sql, /WHERE id = \$1 AND user_id = \$2/);
  assert.deepEqual(lock.values, ['7', 12]);
  const insert = sqlOf(calls, /INSERT INTO account_closures/)[0];
  assert.equal(insert.values[0], 12);
  assert.equal(insert.values[1], 'cash:7');
  assert.equal(insert.values[5], true, 'remembers it was shown in net worth');
  const update = sqlOf(calls, /^\s*UPDATE cash_accounts/)[0];
  assert.match(update.sql, /include_in_net_worth = FALSE WHERE id = \$1 AND user_id = \$2/);
  // Past balances, snapshots and transactions stay: nothing deleted, no snapshot rewritten.
  assert.ok(!calls.some((c) => /DELETE|transactions|linked_accounts/.test(c.sql)));
  assert.ok(!touchesSnapshots(calls));
  assert.ok(!calls.some((c) => /account_preferences/.test(c.sql)), 'manual row needs no provider preference');
  assert.equal(calls.at(-1).sql, 'COMMIT');
});

test('close: a provider-mirrored row keeps its closed state across imports', async (t) => {
  const { client, calls } = fakeClient((sql) => {
    if (/^SELECT \* FROM debts/.test(sql)) return [{ id: 31, account_reference: 'bank:card-9', include_in_net_worth: true }];
    if (/INSERT INTO account_closures/.test(sql)) return [{ account_key: 'bank:card-9', account_table: 'debts', account_id: 31, closed_on: '2026-12-18' }];
    return [];
  });
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(closeHandler, { table: 'debts', id: '31' });
  assert.equal(res.status, 200);
  assert.equal(sqlOf(calls, /INSERT INTO account_closures/)[0].values[1], 'bank:card-9');
  const pref = sqlOf(calls, /INSERT INTO account_preferences/)[0];
  assert.deepEqual(pref.values, [12, 'bank:card-9', false]);
});

test('close: another member’s account is 404 and nothing is written', async (t) => {
  const { client, calls } = fakeClient(() => []);
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(closeHandler, { userId: 13 });
  assert.equal(res.status, 404);
  assert.ok(!calls.some((c) => /INSERT|^\s*UPDATE/.test(c.sql)));
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});

test('close: an already closed account is 409 and unchanged', async (t) => {
  const { client, calls } = fakeClient((sql) => {
    if (/^SELECT \* FROM cash_accounts/.test(sql)) return [{ id: 7, include_in_net_worth: false }];
    if (/^SELECT \* FROM account_closures/.test(sql)) return [{ account_key: 'cash:7', account_table: 'cash_accounts', account_id: 7, closed_on: '2026-12-01' }];
    return [];
  });
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(closeHandler);
  assert.equal(res.status, 409);
  assert.equal(res.data.closure.closed_on, '2026-12-01', 'the original close date stands');
  assert.ok(!sqlOf(calls, /^\s*UPDATE/).length);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});

test('reopen: restores the earlier "Show in net worth" choice', async (t) => {
  const { client, calls } = fakeClient((sql) => {
    if (/^SELECT \* FROM cash_accounts/.test(sql)) return [{ id: 7, include_in_net_worth: false }];
    if (/DELETE FROM account_closures/.test(sql)) return [{ include_before: false }];
    return [];
  });
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(reopenHandler);
  assert.deepEqual(res, { status: 200, data: { reopened: true, include_in_net_worth: false } });
  const del = sqlOf(calls, /DELETE FROM account_closures/)[0];
  assert.match(del.sql, /WHERE user_id = \$1 AND account_key = \$2/);
  assert.deepEqual(del.values, [12, 'cash:7']);
  assert.deepEqual(sqlOf(calls, /^\s*UPDATE cash_accounts/)[0].values, [7, 12, false]);
  assert.ok(!touchesSnapshots(calls));
});

test('reopen: an open account is 409', async (t) => {
  const { client, calls } = fakeClient((sql) => (/^SELECT \* FROM cash_accounts/.test(sql) ? [{ id: 7 }] : []));
  t.mock.method(pool, 'connect', async () => client);
  assert.equal((await call(reopenHandler)).status, 409);
  assert.ok(!sqlOf(calls, /^\s*UPDATE/).length);
});

test('list: only the caller’s closures', async (t) => {
  const query = t.mock.method(pool, 'query', async () => ({
    rows: [{ account_key: 'cash:7', account_table: 'cash_accounts', account_id: '7', closed_on: '2026-12-18' }],
  }));
  const res = await call(listHandler);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.closed, [{ account_key: 'cash:7', table: 'cash_accounts', id: '7', closed_on: '2026-12-18' }]);
  const [sql, values] = query.mock.calls[0].arguments;
  assert.match(sql, /WHERE user_id = \$1/);
  assert.deepEqual(values, [12]);
});

test('Show in net worth cannot be turned back on while an account is closed', async (t) => {
  const { client, calls } = fakeClient((sql) => {
    if (/^\s*UPDATE cash_accounts/.test(sql)) return [{ id: 7, include_in_net_worth: true }];
    if (/FROM account_closures/.test(sql)) return [{ '?column?': 1 }];
    return [];
  });
  t.mock.method(pool, 'connect', async () => client);
  const res = await call(patchHandler, { body: { include_in_net_worth: true } });
  assert.equal(res.status, 409);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
  // Renaming a closed account is still fine.
  const renamed = fakeClient((sql) => (/^\s*UPDATE cash_accounts/.test(sql) ? [{ id: 7, label: 'Old savings' }] : []));
  t.mock.method(pool, 'connect', async () => renamed.client);
  assert.equal((await call(patchHandler, { body: { display_name: 'Old savings' } })).status, 200);
  assert.ok(!renamed.calls.some((c) => /account_closures/.test(c.sql)));
});

test('net worth: unchanged up to the close date, zero for the account after it', async () => {
  const { buildHomeAccounts, accountSnapshotValues } = await import('../shared/home-accounts.mjs');
  const everyday = { id: 7, label: 'Everyday', balance: '1200.50', include_in_net_worth: true };
  const savings = { id: 8, label: 'Old savings', balance: '2500.00', include_in_net_worth: true };

  // Up to and including the close date: both accounts count, and the snapshots
  // already stored for those days are never rewritten (asserted above).
  const before = summarizeAssets({ cashAccounts: [everyday, savings] });
  assert.equal(before.cashTotal, 3700.5);
  const beforeValues = accountSnapshotValues(buildHomeAccounts({ cash: [everyday, savings] }));
  assert.deepEqual(beforeValues, [{ account_key: 'cash:7', net_worth: 1200.5 }, { account_key: 'cash:8', net_worth: 2500 }]);

  // After the close date the closed row (include_in_net_worth = false) counts as zero
  // in the headline totals and gets no new daily account snapshot.
  const closed = { ...savings, include_in_net_worth: false };
  const after = summarizeAssets({ cashAccounts: [everyday, closed] });
  assert.equal(after.cashTotal, 1200.5);
  const afterValues = accountSnapshotValues(buildHomeAccounts({ cash: [everyday, closed] }));
  assert.deepEqual(afterValues, [{ account_key: 'cash:7', net_worth: 1200.5 }]);
  // Its balance is still on the row (history and the account page keep it).
  assert.equal(closed.balance, '2500.00');
  assert.deepEqual(buildHomeAccounts({ cash: [closed] }, { hidden: true }).map((a) => a.id), ['cash:8']);
});
