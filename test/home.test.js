'use strict';
// GET /v1/home (HEL-171): one request for the Home page. Its sections share
// their reads, every statement is for the signed-in member, and a section that
// fails is named instead of showing $0.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const pool = require('../db/pool');
const { sharedRead, withSharedReads } = require('../lib/shared-reads');
const { loadHome, homeHandler } = require('../services/home');

const ACCOUNTS = [
  { key: 'cashAccounts', accounts: [
    { id: 2, label: 'Savings', balance: 900, created_at: '2026-12-02T01:02:03.123456+00:00', updated_at: null },
    { id: 1, label: 'Everyday', balance: 100, created_at: '2026-12-01T00:00:00+00:00', updated_at: '2026-12-03T00:00:00+00:00' },
  ] },
  { key: 'debts', accounts: [{ id: 5, label: 'Card', kind: 'credit_card', balance: 40, created_at: '2026-12-01T00:00:00+00:00' }] },
];

/** A member's database; `fail` makes matching statements throw. */
function fakeDatabase(t, { fail } = {}) {
  const statements = [];
  t.mock.method(console, 'error', () => {});
  t.mock.method(pool, 'query', async (sql, params) => {
    statements.push(sql);
    assert.equal(params[0], 42, 'every statement is for the signed-in member');
    assert.match(sql, /user_id\s*=\s*\$1|FROM users WHERE id = \$1|INSERT INTO/, sql);
    if (/AS ready/.test(sql)) return { rows: [{ ready: true }] }; // stored facts (db/transaction-facts.js)
    if (fail?.test(sql)) throw new Error('unavailable');
    if (/AS accounts\s+FROM cash_accounts/.test(sql)) return { rows: ACCOUNTS };
    if (/FROM user_profiles/.test(sql)) return { rows: [{ user_id: 42, annual_income: '90000', cash_savings: '5' }] };
    return { rows: [] };
  });
  return { statements, count: (pattern) => statements.filter((sql) => pattern.test(sql)).length };
}

test('the sections share one read of the profile, the accounts and the budgets', async (t) => {
  const db = fakeDatabase(t);
  const home = await loadHome(42, { from: '2026-01-01' });
  assert.deepEqual(home.errors, []);
  assert.equal(db.count(/FROM user_profiles/), 1);
  assert.equal(db.count(/AS accounts\s+FROM cash_accounts/), 1);
  assert.equal(db.count(/FROM equity_grants/), 1);
  assert.equal(db.count(/FROM budgets/), 1);
  assert.equal(db.count(/FROM valuations\s+WHERE user_id = \$1/), db.count(/FROM holdings/), 'one canonical read');
  assert.ok(db.statements.length <= 40, `${db.statements.length} statements`);
});

test('accounts are oldest first, with ids and times as the table endpoints send them', async (t) => {
  fakeDatabase(t);
  const { accounts } = await loadHome(42);
  assert.deepEqual(accounts.cash.map((a) => [a.id, a.created_at, a.updated_at]), [
    ['1', '2026-12-01T00:00:00.000Z', '2026-12-03T00:00:00.000Z'],
    ['2', '2026-12-02T01:02:03.123Z', null],
  ]);
  assert.deepEqual([accounts.debts.length, accounts.super, accounts.other], [1, [], []]);
});

test('a section that fails is null and named, and the others still load', async (t) => {
  fakeDatabase(t, { fail: /FROM budgets/ });
  const home = await loadHome(42);
  // The score leaves out a budget it can't read, so only the budget section fails.
  assert.deepEqual(home.errors, ['budgets']);
  assert.equal(home.budgets, null);
  assert.equal(home.accounts.cash.length, 2);
  assert.equal(home.score.ok, true);
});

test('when the accounts fail, the sections built on them are named', async (t) => {
  fakeDatabase(t, { fail: /AS accounts\s+FROM cash_accounts/ });
  const home = await loadHome(42);
  assert.deepEqual([...home.errors].sort(), ['accounts', 'estimates', 'score', 'typed']);
  for (const name of home.errors) assert.equal(home[name], null, name);
});

test('signed-out and invalid requests run no query', async (t) => {
  const db = fakeDatabase(t);
  const call = async (session, query) => {
    const out = { status: 200 };
    const res = { status(code) { out.status = code; return res; }, json() { return res; } };
    await homeHandler({ session, query }, res);
    return out.status;
  };
  assert.equal(await call({}, {}), 401);
  assert.equal(await call({ userId: 42 }, { from: '2026-02-31' }), 400);
  assert.equal(db.statements.length, 0);
});

test('a shared read is kept for one request and one member only', async () => {
  let reads = 0;
  const read = sharedRead('example', async (userId) => `${userId}:${reads += 1}`);
  assert.notEqual(await read(1), await read(1), 'outside a request it always reads again');
  const [a, b] = await Promise.all([
    withSharedReads(async () => [await read(1), await read(1), await read(2), await withSharedReads(() => read(1))]),
    withSharedReads(() => read(1)),
  ]);
  assert.equal(a[0], a[1]);
  assert.equal(a[0], a[3], 'a nested call joins the open set');
  assert.match(a[2], /^2:/);
  assert.notEqual(a[0], b, 'two requests never share');
});

test('transaction extras from one statement keep their types', async (t) => {
  t.mock.method(require('../db/auth').pool, 'query', async (sql, params) => {
    assert.deepEqual(params, [42, ['7']]);
    assert.equal(sql.match(/user_id = \$1/g).length, 4);
    return { rows: [
      { part: 'meta', items: [{ transaction_id: 7, hidden: true, reviewed_at: '2026-12-29T20:16:21.175999+00:00', note: 'n', merchant_name: 'M', description: null }] },
      { part: 'tags', items: [{ transaction_id: 7, id: 3, name: 'alpha', color: 'sky' }] },
      { part: 'splits', items: [{ transaction_id: 7, id: 4, position: 0, amount: 12.5, category_group: 'Housing', category: null, hidden: false }] },
    ] };
  });
  const { meta, tags, splits } = await require('../db/transaction-detail').getExtras(42, ['7']);
  assert.equal(meta.get('7').reviewed_at.toISOString(), '2026-12-29T20:16:21.175Z');
  assert.deepEqual(tags.get('7'), [{ id: '3', name: 'alpha', color: 'sky' }]);
  assert.deepEqual(splits.get('7'), [{ id: '4', position: 0, amount: 12.5, category_group: 'Housing', category: null, hidden: false }]);
});
