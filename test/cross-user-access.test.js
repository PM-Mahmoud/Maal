'use strict';
// Cross-user access (IDOR) attack tests for the by-ID routes (HEL-245).
//
// The attacker is signed in as their own account and asks for the victim's
// vault file, transaction and goal by ID through the real route handlers and
// the real db modules. Only the pg pool is faked, and the fake behaves like a
// database holding ONE row per table, owned by the victim:
//   - a statement that binds `user_id = $n` to the caller returns the row only
//     to its owner;
//   - a statement on a per-user table with no owner predicate returns the row
//     to anyone (that is the bug this suite exists to catch) and is recorded.
// So a handler that drops its owner filter fails here with the victim's data
// in the response, not just with a missing-string assertion.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const VICTIM = 41;
const ATTACKER = 77;
const RECORD_ID = '9001';

const VICTIM_ROW = {
  id: RECORD_ID, user_id: VICTIM,
  filename: 'victim-payslip.pdf', mime: 'application/pdf', content: Buffer.from('VICTIM-SECRET'),
  storage_key: null, extracted_text: 'VICTIM-SECRET salary 123456',
  description: 'VICTIM-SECRET PHARMACY', amount: '-42.10', status: 'posted', post_date: '2026-12-01',
  name: 'VICTIM-SECRET house deposit', target_amount: '50000', current_amount: '1000', source_type: 'manual',
};

const PER_USER_TABLES = /\b(vault_files|vault_folders|transactions|transaction_\w+|goals)\b/;
let statements = [];   // every data statement the handlers ran
let unscoped = [];     // statements on per-user tables with no owner predicate
let victimRowsTouched = 0;

function run(sql, params = []) {
  if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) return { rows: [], rowCount: 0 };
  statements.push({ sql, params });
  if (!PER_USER_TABLES.test(sql)) return { rows: [], rowCount: 0 };
  const owners = [...sql.matchAll(/\buser_id\s*=\s*\$(\d+)/g)].map((m) => params[Number(m[1]) - 1]);
  if (!owners.length) {
    unscoped.push(sql);
    victimRowsTouched += 1;
    return { rows: [{ ...VICTIM_ROW }], rowCount: 1 };
  }
  if (owners.every((owner) => Number(owner) === VICTIM)) {
    victimRowsTouched += 1;
    return { rows: [{ ...VICTIM_ROW }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

global.__maalPool = {
  query: async (sql, params) => run(sql, params),
  connect: async () => ({ query: async (sql, params) => run(sql, params), release() {} }),
};

const router = require('../routes/api');

function handlerFor(method, path) {
  const layer = router.stack.find(({ route }) => route?.path === path && route.methods[method]);
  assert.ok(layer, `route ${method.toUpperCase()} ${path} exists`);
  return layer.route.stack.at(-1).handle;
}

async function call(method, path, userId, body = {}) {
  statements = []; unscoped = []; victimRowsTouched = 0;
  const out = { status: 200, body: undefined };
  const res = {
    status(code) { out.status = code; return this; },
    json(value) { out.body = value; return this; },
    send(value) { out.body = value; return this; },
    setHeader() {}, set() { return this; },
  };
  await handlerFor(method, path)({ session: { userId }, params: { id: RECORD_ID }, body, query: {}, get() {}, headers: {} }, res);
  return out;
}

function assertNothingLeaked(out, label) {
  assert.deepEqual(unscoped, [], `${label}: every statement on a per-user table must filter by user_id`);
  assert.equal(victimRowsTouched, 0, `${label}: no victim row may be read or changed`);
  const text = Buffer.isBuffer(out.body) ? out.body.toString() : JSON.stringify(out.body ?? '');
  assert.ok(!text.includes('VICTIM-SECRET'), `${label}: response must not contain the victim's data`);
  assert.ok(statements.length > 0, `${label}: the handler reached the database (the test exercised the query)`);
  for (const { sql, params } of statements.filter((s) => PER_USER_TABLES.test(s.sql))) {
    for (const m of sql.matchAll(/\buser_id\s*=\s*\$(\d+)/g)) {
      assert.equal(Number(params[Number(m[1]) - 1]), ATTACKER, `${label}: owner predicate is bound to the signed-in user`);
    }
  }
}

// Routes that answer 404 when the record is not the caller's.
const NOT_FOUND_ROUTES = [
  ['get', '/v1/vault/:id'],
  ['post', '/v1/vault/:id/extract'],
  ['patch', '/v1/vault/:id', { filename: 'Mine now' }],
  ['patch', '/v1/vault/:id', { folderId: null }],
  ['patch', '/v1/vault/folders/:id', { name: 'Mine now' }],
  ['delete', '/v1/vault/folders/:id'],
  ['get', '/v1/transactions/:id/detail'],
  ['patch', '/v1/transactions/:id/category', { category_group: 'Other', category: null }],
  ['patch', '/v1/transactions/:id/meta', { hidden: true }],
  ['put', '/v1/transactions/:id/tags', { tag_ids: [] }],
  ['put', '/v1/transactions/:id/splits', { splits: [
    { amount: -20, category_group: 'Other' }, { amount: -22.1, category_group: 'Other' },
  ] }],
  ['delete', '/v1/transactions/:id/splits'],
  ['patch', '/v1/goals/:id', { name: 'Mine now', target_amount: 1 }],
];

for (const [method, path, body] of NOT_FOUND_ROUTES) {
  test(`${method.toUpperCase()} ${path}: another user's record is 404 and nothing leaks`, async () => {
    const out = await call(method, path, ATTACKER, body);
    assert.equal(out.status, 404, `expected 404, got ${out.status} ${JSON.stringify(out.body)}`);
    assertNothingLeaked(out, `${method} ${path}`);
  });
}

// Deletes answer { ok: true } either way, so the proof is that the DELETE was
// bound to the caller and removed nothing of the victim's.
for (const path of ['/v1/vault/:id', '/v1/goals/:id']) {
  test(`DELETE ${path}: another user's record is not deleted`, async () => {
    const out = await call('delete', path, ATTACKER);
    assert.ok(out.status === 200 || out.status === 404);
    assertNothingLeaked(out, `delete ${path}`);
    assert.ok(statements.some((s) => /^\s*DELETE\b/i.test(s.sql)), 'the DELETE statement ran');
  });
}

test('signed-out requests are refused before any query', async () => {
  for (const [method, path, body] of [...NOT_FOUND_ROUTES, ['delete', '/v1/vault/:id'], ['delete', '/v1/goals/:id']]) {
    const out = await call(method, path, undefined, body);
    assert.equal(out.status, 401, `${method} ${path}`);
    assert.equal(statements.length, 0, `${method} ${path} ran no query`);
  }
});

// Control: the fake really does hand the row to its owner, so the 404s above
// come from the owner filter and not from a fake that never returns anything.
test('control: the owner can read their own vault file and transaction', async () => {
  const file = await call('get', '/v1/vault/:id', VICTIM);
  assert.equal(file.status, 200);
  assert.equal(file.body.toString(), 'VICTIM-SECRET');
  const txn = await call('get', '/v1/transactions/:id/detail', VICTIM);
  assert.equal(txn.status, 200);
  assert.equal(txn.body.transaction.description, 'VICTIM-SECRET PHARMACY');
});

// Control: the detector itself works. A handler-shaped query without an owner
// predicate is flagged and would hand over the victim's row.
test('control: an unscoped statement is caught by this suite', async () => {
  statements = []; unscoped = []; victimRowsTouched = 0;
  const r = await global.__maalPool.query('SELECT filename, content FROM vault_files WHERE id = $1', [RECORD_ID]);
  assert.equal(r.rows.length, 1);
  assert.equal(unscoped.length, 1);
  assert.throws(() => assertNothingLeaked({ body: r.rows[0].filename }, 'unscoped'));
});
