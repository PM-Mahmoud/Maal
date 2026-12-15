'use strict';
// Accounts page (Figma page 22): account owner, account detail and
// "Include in spending". Deterministic: the pool is stubbed.

const assert = require('node:assert/strict');
const test = require('node:test');
const pool = require('../db/pool');
const api = require('../routes/api');
const settings = require('../lib/account-settings');
const txnDb = require('../db/transactions');

function route(path, method) {
  return api.stack.find(({ route: r }) => r?.path === path && r.methods[method]).route.stack[0].handle;
}

async function call(handler, req) {
  let status = 200;
  let data;
  await handler({ query: {}, params: {}, ...req }, {
    status(code) { status = code; return this; },
    json(value) { data = value; },
  });
  return { status, data };
}

function stubPool(rows = []) {
  const calls = [];
  const original = pool.query;
  pool.query = async (sql, values) => { calls.push({ sql: String(sql), values }); return { rows }; };
  return { calls, restore() { pool.query = original; } };
}

test('owner and account detail validation', () => {
  assert.equal(settings.validateOwner(undefined).ok, true);
  assert.equal(settings.validateOwner('').ok, true);
  assert.equal(settings.validateOwner('shared').ok, true);
  assert.equal(settings.validateOwner('someone').ok, false);
  assert.equal(settings.validateAccountDetail('online_saver').ok, true);
  assert.equal(settings.validateAccountDetail('rocket').ok, false);
});

test('spending keys: provider reference first, else cash:<id> for cash accounts', () => {
  assert.equal(settings.spendingKeyFor('cash_accounts', { id: 12 }), 'cash:12');
  assert.equal(settings.spendingKeyFor('cash_accounts', { id: 12, account_reference: 'bank:abc-1' }), 'bank:abc-1');
  assert.equal(settings.spendingKeyFor('debts', { id: 3 }), null);
  assert.equal(settings.spendingKeyFor('debts', { id: 3, account_reference: 'bank:card-9' }), 'bank:card-9');
  assert.equal(settings.isSpendingKey('cash:12'), true);
  assert.equal(settings.isSpendingKey('cash:12; DROP'), false);
  assert.equal(settings.isSpendingKey(12), false);
});

test('spending input validation', () => {
  assert.equal(settings.validateSpendingInput({ account_key: 'cash:1', include: 'no' }).ok, false);
  assert.equal(settings.validateSpendingInput({ account_key: 'nope', include: true }).ok, false);
  assert.deepEqual(settings.validateSpendingInput({ account_key: 'cash:1', include: false }), { ok: true, key: 'cash:1', include: false });
});

test('PUT /v1/account-spending excludes and includes, scoped to the user', async () => {
  const handler = route('/v1/account-spending', 'put');
  const unauth = await call(handler, { body: { account_key: 'cash:1', include: false }, session: {} });
  assert.equal(unauth.status, 401);
  const bad = await call(handler, { body: { account_key: 'x', include: false }, session: { userId: 5 } });
  assert.equal(bad.status, 400);

  const s = stubPool([{ account_key: 'cash:1' }]);
  try {
    const off = await call(handler, { body: { account_key: 'cash:1', include: false }, session: { userId: 5 } });
    assert.equal(off.status, 200);
    assert.deepEqual(off.data, { excluded: ['cash:1'] });
    assert.match(s.calls[0].sql, /INSERT INTO account_spending_exclusions/);
    assert.deepEqual(s.calls[0].values, [5, 'cash:1']);
    assert.match(s.calls[1].sql, /WHERE user_id = \$1/);
    s.calls.length = 0;
    await call(handler, { body: { account_key: 'cash:1', include: true }, session: { userId: 5 } });
    assert.match(s.calls[0].sql, /DELETE FROM account_spending_exclusions WHERE user_id = \$1 AND account_key = \$2/);
  } finally { s.restore(); }
});

test('transactions: spendingOnly drops excluded accounts; account= returns one account', async () => {
  const s = stubPool([]);
  try {
    await txnDb.getTransactionsWithCategory(7, 500, { spendingOnly: true });
    assert.match(s.calls[0].sql, /NOT EXISTS \(SELECT 1 FROM account_spending_exclusions sx\s+WHERE sx.user_id = \$1/);
    assert.deepEqual(s.calls[0].values, [7, 500]);
    await txnDb.getTransactionsWithCategory(7, 500, { account: 'cash:4' });
    assert.doesNotMatch(s.calls[1].sql, /account_spending_exclusions/);
    assert.match(s.calls[1].sql, /= \$3/);
    assert.deepEqual(s.calls[1].values, [7, 500, 'cash:4']);
    await txnDb.getTransactionsWithCategory(7, 500);
    assert.doesNotMatch(s.calls[2].sql, /account_spending_exclusions/);
  } finally { s.restore(); }
});

test('GET /v1/transactions rejects a malformed account key', async () => {
  const handler = route('/v1/transactions', 'get');
  const r = await call(handler, { query: { account: '1 OR 1=1' }, session: { userId: 5 } });
  assert.equal(r.status, 400);
});

test('generic table writes reject an unknown owner', async () => {
  const generic = api.stack.find(({ route: r }) => r?.path === '/v1/:table').route.stack[0].handle;
  const r = await call(generic, { method: 'POST', params: { table: 'cash_accounts' }, body: { label: 'x', owner: 'boss' }, session: { userId: 5 } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /Owner/);
});

test.after(() => pool.end?.().catch(() => {}));
