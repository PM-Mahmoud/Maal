'use strict';
// test/account-deletion.test.js
// Deterministic tests for services/account-deletion.js — no DB, Stripe or
// bucket: every dependency is a recording fake.

const assert = require('assert');
const { deleteAccount } = require('../services/account-deletion');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.stack || e.message}`); failed++; }
}

const quietLog = { error() {}, log() {} };

function fakePool({ customerId = null, storageKeys = [], userExists = true, sessionRows = 2 } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/^SELECT stripe_customer_id FROM users/.test(sql)) {
        return { rows: userExists ? [{ stripe_customer_id: customerId }] : [] };
      }
      if (/FROM vault_files/.test(sql)) return { rows: storageKeys.map((k) => ({ storage_key: k })) };
      if (/^DELETE FROM users/.test(sql)) return { rowCount: 1, rows: [] };
      if (/DELETE FROM session/.test(sql)) return { rowCount: sessionRows, rows: [] };
      throw new Error('unexpected SQL: ' + sql);
    },
  };
}

function fakeStripe(subs, { failOn } = {}) {
  const events = [];
  return {
    events,
    checkout: { sessions: {
      async list() { return { data: [{ id: 'cs_open', status: 'open' }] }; },
      async expire(id) { events.push(['expire', id]); },
    } },
    subscriptions: {
      async list(args) { events.push(['list', args.customer]); return { data: subs }; },
      async cancel(id) {
        if (failOn === id) throw new Error('stripe down');
        events.push(['cancel', id]);
        return { id, status: 'canceled' };
      },
    },
  };
}

function fakeStorage({ failKeys = [] } = {}) {
  const removed = [];
  return {
    removed,
    async deleteObject(key) {
      if (failKeys.includes(key)) throw new Error('bucket error');
      removed.push(key);
    },
  };
}

(async () => {
  console.log('\nAccount deletion (Settings → Delete account)');

  await test('every SQL statement is scoped to the user id (no IDOR)', async () => {
    const pool = fakePool({ storageKeys: ['vault/7/a.pdf'] });
    await deleteAccount(7, { pool, stripe: null, storage: fakeStorage(), log: quietLog });
    for (const c of pool.calls) {
      assert.ok(/\$1/.test(c.sql), `query must be parameterised: ${c.sql}`);
      assert.ok(c.params[0] === 7 || c.params[0] === '7', `query must bind the user id: ${c.sql}`);
    }
  });

  await test('cancels active subscriptions BEFORE deleting the user', async () => {
    const order = [];
    const pool = fakePool({ customerId: 'cus_123' });
    const origQuery = pool.query.bind(pool);
    pool.query = async (sql, params) => { if (/^DELETE FROM users/.test(sql)) order.push('delete-user'); return origQuery(sql, params); };
    const stripe = fakeStripe([
      { id: 'sub_active', status: 'active' },
      { id: 'sub_trial', status: 'trialing' },
      { id: 'sub_old', status: 'canceled' },
    ]);
    const origCancel = stripe.subscriptions.cancel;
    stripe.subscriptions.cancel = async (id) => { order.push('cancel:' + id); return origCancel(id); };
    const r = await deleteAccount(7, { pool, stripe, storage: null, log: quietLog });
    assert.deepStrictEqual(order, ['cancel:sub_active', 'cancel:sub_trial', 'delete-user']);
    assert.strictEqual(r.subscriptionsCancelled, 2);
    assert.strictEqual(r.deleted, true);
  });

  await test('a customer Stripe no longer has does not block the deletion', async () => {
    const stripe = fakeStripe([]);
    stripe.checkout.sessions.list = async () => { throw Object.assign(new Error('No such customer'), { code: 'resource_missing', param: 'customer' }); };
    const r = await deleteAccount(7, { pool: fakePool({ customerId: 'cus_1' }), stripe, storage: null, log: quietLog });
    assert.strictEqual(r.deleted, true);
  });

  await test('a Stripe failure aborts the deletion — nothing is deleted', async () => {
    const pool = fakePool({ customerId: 'cus_123' });
    const stripe = fakeStripe([{ id: 'sub_active', status: 'active' }], { failOn: 'sub_active' });
    await assert.rejects(
      () => deleteAccount(7, { pool, stripe, storage: null, log: quietLog }),
      (e) => e.code === 'billing_cancel_failed'
    );
    assert.ok(!pool.calls.some((c) => /^DELETE/.test(c.sql)), 'no DELETE may run after a billing failure');
  });

  await test('no Stripe customer (or no Stripe configured) still deletes', async () => {
    const pool = fakePool({ customerId: null });
    const stripe = fakeStripe([]);
    const r = await deleteAccount(7, { pool, stripe, storage: null, log: quietLog });
    assert.strictEqual(r.deleted, true);
    assert.deepStrictEqual(stripe.events, [], 'Stripe is not called without a customer id');
  });

  await test('a Stripe customer with Stripe unavailable fails closed', async () => {
    const pool = fakePool({ customerId: 'cus_9' });
    await assert.rejects(
      () => deleteAccount(7, { pool, stripe: null, storage: null, log: quietLog }),
      (e) => e.code === 'billing_cancel_failed'
    );
    assert.ok(!pool.calls.some((c) => /^DELETE/.test(c.sql)));
  });

  await test('purges other devices’ sessions for this user only', async () => {
    const pool = fakePool({ sessionRows: 3 });
    const r = await deleteAccount(42, { pool, stripe: null, storage: null, log: quietLog });
    const purge = pool.calls.find((c) => /DELETE FROM session/.test(c.sql));
    assert.ok(purge, 'session purge must run');
    assert.ok(/sess->>'userId' = \$1/.test(purge.sql));
    assert.deepStrictEqual(purge.params, ['42']);
    assert.strictEqual(r.sessionsPurged, 3);
  });

  await test('removes Vault files from object storage BEFORE the cascade', async () => {
    const order = [];
    const pool = fakePool({ storageKeys: ['vault/7/a.pdf', 'vault/7/b.pdf'] });
    const origQuery = pool.query.bind(pool);
    pool.query = async (sql, params) => { if (/^DELETE FROM users/.test(sql)) order.push('delete-user'); return origQuery(sql, params); };
    const storage = fakeStorage();
    const origDel = storage.deleteObject;
    storage.deleteObject = async (k) => { order.push('blob'); return origDel(k); };
    const r = await deleteAccount(7, { pool, stripe: null, storage, log: quietLog });
    assert.deepStrictEqual(order, ['blob', 'blob', 'delete-user']);
    assert.deepStrictEqual(storage.removed, ['vault/7/a.pdf', 'vault/7/b.pdf']);
    assert.strictEqual(r.filesRemoved, 2);
  });

  await test('a bucket error refuses the deletion (fail closed)', async () => {
    const pool = fakePool({ storageKeys: ['vault/7/a.pdf', 'vault/7/b.pdf'] });
    const storage = fakeStorage({ failKeys: ['vault/7/b.pdf'] });
    await assert.rejects(
      () => deleteAccount(7, { pool, stripe: null, storage, log: quietLog }),
      (e) => e.code === 'storage_delete_failed'
    );
    assert.ok(!pool.calls.some((c) => /^DELETE FROM users/.test(c.sql)));
  });

  await test('someone paying through Apple is told first, then can still delete', async () => {
    const pool = fakePool();
    const deps = { pool, stripe: null, storage: null, log: quietLog, appleMembership: async () => ({ productId: 'x' }) };
    await assert.rejects(() => deleteAccount(7, deps), (e) => e.code === 'app_store_membership');
    assert.ok(!pool.calls.some((c) => /^DELETE/.test(c.sql)));
    assert.strictEqual((await deleteAccount(7, deps, { appStoreAcknowledged: true })).deleted, true);
  });

  await test('households are handed on before the user row goes, or nothing is deleted', async () => {
    const pool = fakePool();
    const seen = [];
    const deps = { pool, stripe: null, storage: null, log: quietLog, leaveHouseholds: async (id) => { seen.push(id, pool.calls.some((c) => /^DELETE/.test(c.sql))); } };
    assert.strictEqual((await deleteAccount(7, deps)).deleted, true);
    assert.deepStrictEqual(seen, [7, false]);
    const failing = fakePool();
    await assert.rejects(() => deleteAccount(7, { ...deps, pool: failing, leaveHouseholds: async () => { throw new Error('down'); } }), /down/);
    assert.ok(!failing.calls.some((c) => /^DELETE/.test(c.sql)));
  });

  await test('unknown user → not_found, nothing deleted', async () => {
    const pool = fakePool({ userExists: false });
    const r = await deleteAccount(7, { pool, stripe: null, storage: null, log: quietLog });
    assert.deepStrictEqual(r, { deleted: false, reason: 'not_found' });
    assert.ok(!pool.calls.some((c) => /^DELETE/.test(c.sql)));
  });

  await test('rejects a non-numeric user id', async () => {
    await assert.rejects(() => deleteAccount('abc', { pool: fakePool(), stripe: null, storage: null, log: quietLog }), /Invalid user id/);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
