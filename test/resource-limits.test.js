'use strict';

// HEL-234: per-user caps on webhooks and Vault storage, and an escaped JSON
// attribute in the legacy assets template.

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { pool } = require('../db/auth');
const storage = require('../services/storage');

let usedBytes = 0;
let activeWebhooks = 0;
const queries = [];
pool.query = async (sql, params) => {
  queries.push({ sql, params });
  if (/SUM\(size_bytes\)/.test(sql)) return { rows: [{ used: String(usedBytes) }] };
  if (/INSERT INTO vault_files/.test(sql)) return { rows: [{ id: 1 }] };
  if (/INSERT INTO webhooks/.test(sql)) return { rows: activeWebhooks < params[4] ? [{ id: 9, url: params[1] }] : [] };
  return { rows: [] };
};
const baseQuery = pool.query;
pool.connect = async () => ({
  query: async (sql, params) => (/pg_advisory_xact_lock|BEGIN|COMMIT|ROLLBACK/.test(sql) ? { rows: [] } : baseQuery(sql, params)),
  release() {},
});
storage.isConfigured = () => false;

const vault = require('../db/vault');
const ext = require('../db/extensibility');

test('a Vault upload over the per-user quota is refused before storing anything', async () => {
  const quota = vault.vaultQuotaBytes();
  usedBytes = quota - 100;
  queries.length = 0;
  await assert.rejects(
    () => vault.addFile(5, { filename: 'big.pdf', size: 101, content: Buffer.alloc(1) }),
    (e) => e.code === 'VAULT_QUOTA' && e.status === 413,
  );
  assert.ok(!queries.some(({ sql }) => /INSERT INTO vault_files/.test(sql)));
  assert.deepEqual(queries[0].params, [5]);

  usedBytes = quota - 101;
  assert.equal(await vault.addFile(5, { filename: 'fits.pdf', size: 101, content: Buffer.alloc(1) }), 1);
});

// A fake Postgres where the advisory lock is a real mutex held until COMMIT or
// ROLLBACK, and the total is read after a yield, so an unserialised
// check-then-insert would let every parallel upload through.
function racingVaultPool(startBytes) {
  const state = { used: startBytes, lockKeys: [] };
  const locks = new Map();
  const readTotal = async () => {
    const seen = state.used;
    await new Promise((r) => setImmediate(r));
    return { rows: [{ used: String(seen) }] };
  };
  pool.query = async (sql) => (/SUM\(size_bytes\)/.test(sql) ? readTotal() : { rows: [] });
  pool.connect = async () => {
    let held = null;
    const unlock = () => { if (held) { const waiting = locks.get(held); locks.delete(held); held = null; waiting.forEach((r) => r()); } };
    return {
      async query(sql, params) {
        if (/pg_advisory_xact_lock/.test(sql)) {
          state.lockKeys.push(params[0]);
          while (locks.has(params[0])) await new Promise((r) => locks.get(params[0]).push(r));
          held = params[0];
          locks.set(held, []);
        } else if (/COMMIT|ROLLBACK/.test(sql)) unlock();
        else if (/SUM\(size_bytes\)/.test(sql)) return readTotal();
        else if (/INSERT INTO vault_files/.test(sql)) { state.used += params[4]; return { rows: [{ id: 1 }] }; }
        return { rows: [] };
      },
      release: unlock,
    };
  };
  return state;
}

test('parallel Vault uploads cannot exceed the quota, and refused ones leave no stored object', async (t) => {
  const { query, connect } = pool;
  t.after(() => { pool.query = query; pool.connect = connect; });
  const objects = new Set();
  t.mock.method(storage, 'isConfigured', () => true);
  t.mock.method(storage, 'putObject', async (key) => { objects.add(key); });
  t.mock.method(storage, 'deleteObject', async (key) => { objects.delete(key); });

  const quota = vault.vaultQuotaBytes();
  const state = racingVaultPool(quota - 100); // room for exactly one
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => vault.addFile(5, { filename: 'a.pdf', size: 100, content: Buffer.alloc(1) })),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  results.filter((r) => r.status === 'rejected').forEach((r) => assert.equal(r.reason.code, 'VAULT_QUOTA'));
  assert.equal(state.used, quota);
  assert.equal(objects.size, 1);
  assert.ok(state.lockKeys.every((k) => k === 'vault:5'));
});

test('the Vault quota defaults to 500 MB and follows VAULT_QUOTA_MB', () => {
  assert.equal(vault.vaultQuotaBytes(), 500 * 1024 * 1024);
  process.env.VAULT_QUOTA_MB = '50';
  assert.equal(vault.vaultQuotaBytes(), 50 * 1024 * 1024);
  delete process.env.VAULT_QUOTA_MB;
});

test('a user cannot register more than the maximum active webhooks', async () => {
  activeWebhooks = ext.MAX_ACTIVE_WEBHOOKS - 1;
  const row = await ext.createWebhook(5, 'https://example.invalid/hook', 'enc', ['transaction.created']);
  assert.equal(row.id, 9);
  activeWebhooks = ext.MAX_ACTIVE_WEBHOOKS;
  await assert.rejects(() => ext.createWebhook(5, 'https://example.invalid/hook', 'enc', ['transaction.created']), /up to 10 active webhooks/);
  // The count and insert are one statement, scoped to the user.
  const sql = queries.filter((q) => /INSERT INTO webhooks/.test(q.sql)).at(-1);
  assert.match(sql.sql, /COUNT\(\*\) FROM webhooks WHERE user_id=\$1 AND active=TRUE/);
});

// ─── Webhook fan-out resource exhaustion mitigation tests ──────────────────

test('listActiveWebhooks caps the result set at MAX_ACTIVE_WEBHOOKS', async () => {
  const { listActiveWebhooks, MAX_ACTIVE_WEBHOOKS } = require('../db/extensibility');
  const originalQuery = pool.query;
  let captured = null;
  pool.query = async (sql, params) => { captured = { sql, params }; return { rows: [] }; };
  try {
    await listActiveWebhooks(5, 'export.created');
    assert.match(captured.sql, /WHERE user_id=\$1/);
    assert.match(captured.sql, /ORDER BY id LIMIT \$3/);
    assert.equal(captured.params[2], MAX_ACTIVE_WEBHOOKS);
  } finally {
    pool.query = originalQuery;
  }
});

// A fake Postgres where pg_advisory_xact_lock is a real mutex held until
// COMMIT/ROLLBACK, and the conditional insert reads shared state after a
// yield, so an unserialised count-then-insert would overshoot the cap.
function racingWebhookPool(startActive) {
  const state = { active: startActive, inserted: 0, lockKeys: [], usedUsersTable: false };
  const locks = new Map();
  pool.connect = async () => {
    let held = null;
    const release = () => { if (held) { const q = locks.get(held); locks.delete(held); q.forEach((r) => r()); held = null; } };
    return {
      async query(sql, params) {
        if (/\busers\b/.test(sql)) state.usedUsersTable = true;
        if (/pg_advisory_xact_lock/.test(sql)) {
          state.lockKeys.push(params[0]);
          while (locks.has(params[0])) await new Promise((r) => locks.get(params[0]).push(r));
          locks.set(params[0], []); held = params[0];
          return { rows: [] };
        }
        if (/COMMIT|ROLLBACK/.test(sql)) { release(); return { rows: [] }; }
        if (/INSERT INTO webhooks/.test(sql)) {
          const seen = state.active;
          await new Promise((r) => setImmediate(r));
          if (seen >= params[4]) return { rows: [] };
          state.active = seen + 1; state.inserted++;
          return { rows: [{ id: state.inserted, url: params[1], events: params[3], active: true }] };
        }
        return { rows: [] };
      },
      release() { release(); },
    };
  };
  return state;
}

test('concurrent webhook creations cannot exceed the per-user cap', async () => {
  const { createWebhook, MAX_ACTIVE_WEBHOOKS } = require('../db/extensibility');
  const originalConnect = pool.connect;
  const state = racingWebhookPool(MAX_ACTIVE_WEBHOOKS - 1);
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => createWebhook(5, 'https://example.test/hook', 'enc', ['export.created'])),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(state.active, MAX_ACTIVE_WEBHOOKS);
    results.filter((r) => r.status === 'rejected')
      .forEach((r) => assert.match(r.reason.message, /up to 10 active webhooks/));
    // Advisory lock keyed per user; the protected users table is never touched.
    assert.ok(state.lockKeys.every((k) => k === 'webhooks:5'));
    assert.equal(state.usedUsersTable, false);
  } finally {
    pool.connect = originalConnect;
  }
});

function deliveryHarness({ webhookCount, delayMs }) {
  const { createExtensibilityService } = require('../services/extensibility');
  const deliveries = new Map();
  const updates = [];
  const inFlight = { count: 0, peak: 0, perUser: new Map(), perUserPeak: 0 };
  let seq = 0;
  const store = {
    listDispatchRules: async () => [],
    listActiveWebhooks: async () => Array.from({ length: webhookCount }, (_, i) => (
      { id: i + 1, url: `https://example.test/hook${i + 1}`, secret_encrypted: 'plain:s', events: ['export.created'], active: true })),
    createWebhookDelivery: async (userId, webhookId, eventId) => {
      const key = `${webhookId}:${eventId}`;
      if (deliveries.has(key)) return null;
      const row = { id: deliveries.size + 1, userId, webhookId, eventId };
      deliveries.set(key, row);
      return row;
    },
    updateWebhookDelivery: async (id, userId, result) => { updates.push({ id, userId, ...result }); },
    recordActivity: async () => {},
  };
  const service = createExtensibilityService({
    store,
    fetch: async (url, options) => {
      const user = JSON.parse(options.body).data.user;
      inFlight.count++; inFlight.peak = Math.max(inFlight.peak, inFlight.count);
      const u = (inFlight.perUser.get(user) || 0) + 1; inFlight.perUser.set(user, u);
      inFlight.perUserPeak = Math.max(inFlight.perUserPeak, u);
      await new Promise((r) => setTimeout(r, delayMs));
      inFlight.count--; inFlight.perUser.set(user, inFlight.perUser.get(user) - 1);
      return { ok: true, status: 200, text: async () => 'ok' };
    },
    now: () => new Date('2026-08-27T00:00:00.000Z'),
    eventId: () => `event-${++seq}`,
  });
  return { service, deliveries, updates, inFlight };
}

test('per-user delivery budget: at most 3 in flight, overflow recorded as failed (not dropped)', async () => {
  const { service, deliveries, updates, inFlight } = deliveryHarness({ webhookCount: 3, delayMs: 20 });
  const results = await Promise.all(Array.from({ length: 15 },
    (_, i) => service.publishEvent(5, 'export.created', { user: 5, index: i })));
  const succeeded = results.reduce((n, r) => n + r.webhooksSucceeded, 0);
  const failed = results.reduce((n, r) => n + r.webhooksFailed, 0);
  // 45 deliveries: 3 run at once and 30 may wait, so 12 are refused.
  assert.equal(succeeded + failed, 45);
  assert.equal(failed, 12);
  assert.ok(inFlight.perUserPeak <= 3, `per-user peak ${inFlight.perUserPeak}`);
  // Every delivery, refused or sent, has a row in the user's delivery log.
  assert.equal(deliveries.size, 45);
  const refused = updates.filter((u) => u.status === 'failed');
  assert.equal(refused.length, 12);
  refused.forEach((u) => {
    assert.equal(u.userId, 5);
    assert.equal(u.attempts, 0);
    assert.match(u.error, /too many webhook deliveries were already queued/);
  });
});

test('refused deliveries stay idempotent per webhook and event', async () => {
  const { service, deliveries, updates } = deliveryHarness({ webhookCount: 1, delayMs: 5 });
  // 40 publishes of the SAME event id: one row only, nothing double-recorded.
  const results = await Promise.all(Array.from({ length: 40 },
    () => service.publishEvent(5, 'export.created', { user: 5 }, { eventId: 'same-event' })));
  assert.equal(deliveries.size, 1);
  assert.equal(updates.length, 1);
  assert.equal(results.reduce((n, r) => n + r.webhooksSucceeded + r.webhooksFailed, 0), 1);
});

test('global delivery budget caps concurrency across users at 20', async () => {
  const { service, inFlight } = deliveryHarness({ webhookCount: 1, delayMs: 30 });
  await Promise.all(Array.from({ length: 30 },
    (_, i) => service.publishEvent(i + 1, 'export.created', { user: i + 1 })));
  assert.ok(inFlight.peak <= 20, `global peak ${inFlight.peak}`);
  assert.ok(inFlight.peak >= 10, 'deliveries for different users still run in parallel');
});
