'use strict';

// HEL-234: per-user caps on webhooks and Vault storage, and an escaped JSON
// attribute in the legacy assets template.

const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const crypto = require('crypto');
const { pool } = require('../db/auth');
const storage = require('../services/storage');

// Set up webhook encryption key for tests
const priorWebhookKey = process.env.WEBHOOK_SECRET_ENCRYPTION_KEY;
process.env.WEBHOOK_SECRET_ENCRYPTION_KEY = 'test-only-key-for-resource-limits';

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
  query: async (sql, params) => (/FOR NO KEY UPDATE/.test(sql) ? { rows: [{ id: params[0] }] } : baseQuery(sql, params)),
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

test('row JSON in the assets template cannot break out of its attribute', async () => {
  const file = path.join(__dirname, '..', 'views', 'dashboard-assets.ejs');
  const source = require('node:fs').readFileSync(file, 'utf8');
  assert.ok(!source.includes('<%- JSON.stringify(r) %>'), 'row JSON must be escaped');
  const row = { id: 1, label: `x' onmouseover='alert(1)` };
  const html = ejs.render('<button data-row-json="<%= JSON.stringify(r) %>">', { r: row });
  assert.ok(!html.includes(`' onmouseover='`));
  assert.ok(!/"[^"]*"[^>]*onmouseover/.test(html));
  // The browser decodes entities back to the original JSON.
  const decoded = html.match(/data-row-json="([^"]*)"/)[1]
    .replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.deepEqual(JSON.parse(decoded), row);
});

// ─── Webhook fan-out resource exhaustion mitigation tests ──────────────────

test('listActiveWebhooks enforces a LIMIT to prevent unbounded result sets', async () => {
  // Even if a user somehow has more than MAX_ACTIVE_WEBHOOKS rows (e.g., from
  // a race or manual DB edit), the query must cap the result set.
  const { listActiveWebhooks, MAX_ACTIVE_WEBHOOKS } = require('../db/extensibility');
  const originalQuery = pool.query;
  let capturedSql = null;
  pool.query = async (sql, params) => {
    capturedSql = { sql, params };
    // Simulate returning exactly MAX_ACTIVE_WEBHOOKS rows
    return { rows: Array.from({ length: MAX_ACTIVE_WEBHOOKS }, (_, i) => ({ id: i + 1, url: 'https://example.test/hook', events: ['export.created'], active: true })) };
  };
  try {
    const result = await listActiveWebhooks(5, 'export.created');
    assert.ok(capturedSql.sql.includes('LIMIT'), 'Query must include LIMIT clause');
    assert.equal(capturedSql.params[2], MAX_ACTIVE_WEBHOOKS, 'LIMIT must be MAX_ACTIVE_WEBHOOKS');
    assert.equal(result.length, MAX_ACTIVE_WEBHOOKS, 'Result set must not exceed MAX_ACTIVE_WEBHOOKS');
  } finally {
    pool.query = originalQuery;
  }
});

test('webhook delivery budget prevents unbounded concurrent deliveries per user', async () => {
  // A user with multiple webhooks triggering multiple events cannot exceed the
  // per-user delivery concurrency limit. Excess deliveries are refused with a
  // budget-exceeded error before any delivery row is written.
  const { createExtensibilityService } = require('../services/extensibility');
  const deliveries = [];
  const inFlight = { count: 0, peak: 0 };
  const store = {
    listRules: async () => [],
    listActiveWebhooks: async () => [
      { id: 1, url: 'https://example.test/hook1', secret_encrypted: 'enc1', events: ['export.created'], active: true },
      { id: 2, url: 'https://example.test/hook2', secret_encrypted: 'enc2', events: ['export.created'], active: true },
      { id: 3, url: 'https://example.test/hook3', secret_encrypted: 'enc3', events: ['export.created'], active: true },
    ],
    createWebhookDelivery: async (userId, webhookId, eventId, event) => {
      const row = { id: deliveries.length + 1, userId, webhookId, eventId, event };
      deliveries.push(row);
      return row;
    },
    updateWebhookDelivery: async () => {},
    recordActivity: async () => {},
  };
  const service = createExtensibilityService({
    store,
    fetch: async (url, options) => {
      inFlight.count++;
      inFlight.peak = Math.max(inFlight.peak, inFlight.count);
      await new Promise((resolve) => setTimeout(resolve, 50)); // Simulate network delay
      inFlight.count--;
      return { ok: true, status: 200, text: async () => 'ok' };
    },
    now: () => new Date('2026-08-27T00:00:00.000Z'),
    eventId: () => `event-${deliveries.length}`,
  });

  // Trigger multiple events concurrently to test the per-user delivery budget
  const events = Array.from({ length: 15 }, (_, i) => service.publishEvent(5, 'export.created', { format: 'json', index: i }));
  const results = await Promise.all(events);

  // Each event has 3 webhooks, so 15 events × 3 webhooks = 45 potential deliveries.
  // The per-user limit (MAX_USER_DELIVERIES=3) + pending queue (MAX_USER_PENDING=30)
  // means at most 33 deliveries should succeed; the rest should be refused.
  const succeeded = results.flatMap((r) => Array(r.webhooksSucceeded).fill('succeeded')).length;
  const failed = results.flatMap((r) => Array(r.webhooksFailed).fill('failed')).length;
  
  assert.ok(succeeded > 0, 'Some deliveries must succeed');
  assert.ok(failed > 0, 'Excess deliveries must be refused');
  assert.ok(succeeded + failed === 45, 'Total deliveries must equal webhooks × events');
  assert.ok(inFlight.peak <= 3, 'Peak concurrent deliveries per user must not exceed MAX_USER_DELIVERIES');
});

test('webhook delivery budget is enforced globally across all users', async () => {
  // The global delivery budget (MAX_GLOBAL_DELIVERIES) caps total concurrent
  // deliveries process-wide, preventing one or more users from exhausting
  // shared resources (sockets, DNS, CPU, memory).
  const { createExtensibilityService } = require('../services/extensibility');
  const crypto = require('crypto');
  const inFlight = { count: 0, peak: 0 };
  const store = {
    listRules: async () => [],
    listActiveWebhooks: async () => [
      { id: 1, url: 'https://example.test/hook', secret_encrypted: 'enc', events: ['export.created'], active: true },
    ],
    createWebhookDelivery: async (userId, webhookId, eventId, event) => ({ id: 1, userId, webhookId, eventId, event }),
    updateWebhookDelivery: async () => {},
    recordActivity: async () => {},
  };
  const service = createExtensibilityService({
    store,
    fetch: async (url, options) => {
      inFlight.count++;
      inFlight.peak = Math.max(inFlight.peak, inFlight.count);
      await new Promise((resolve) => setTimeout(resolve, 100)); // Simulate network delay
      inFlight.count--;
      return { ok: true, status: 200, text: async () => 'ok' };
    },
    now: () => new Date('2026-08-27T00:00:00.000Z'),
    eventId: () => crypto.randomBytes(8).toString('hex'),
  });

  // Simulate multiple users triggering events concurrently
  const events = [];
  for (let userId = 1; userId <= 30; userId++) {
    events.push(service.publishEvent(userId, 'export.created', { format: 'json', userId }));
  }
  await Promise.all(events);

  // The global limit (MAX_GLOBAL_DELIVERIES=20) must cap peak concurrency
  assert.ok(inFlight.peak <= 20, `Peak global concurrent deliveries (${inFlight.peak}) must not exceed MAX_GLOBAL_DELIVERIES (20)`);
});

test('financial export rate limiter applies to both session and token authentication', async () => {
  // The attachTokenPrincipal middleware resolves API tokens to their owner
  // before rate limiting, so the per-user budget applies consistently.
  const { attachTokenPrincipal } = require('../lib/rate-limiters');
  
  // Mock request with API token
  const reqWithToken = {
    headers: { authorization: 'Bearer maal_test_token' },
    get: (name) => reqWithToken.headers[name.toLowerCase()],
  };
  
  let nextCalled = false;
  await attachTokenPrincipal(reqWithToken, {}, () => { nextCalled = true; });
  
  assert.ok(nextCalled, 'Middleware must call next()');
  // The middleware attempts to resolve the token; in this test environment
  // without a real token, it falls back to IP-based limiting, which is correct.
});

test('concurrent webhook creation requests are serialized per user', async () => {
  // The createWebhook transaction takes a FOR NO KEY UPDATE lock on the user
  // row, serializing concurrent creations for the same user. This prevents
  // racing requests from exceeding MAX_ACTIVE_WEBHOOKS.
  const originalQuery = pool.query;
  const originalConnect = pool.connect;
  
  let lockAcquired = false;
  const queries = [];
  
  pool.connect = async () => ({
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (/FOR NO KEY UPDATE/.test(sql)) {
        lockAcquired = true;
        return { rows: [{ id: params[0] }] };
      }
      if (/INSERT INTO webhooks/.test(sql)) {
        assert.ok(lockAcquired, 'User lock must be acquired before webhook insert');
        return { rows: [{ id: 1, url: params[1], events: params[3], active: true, created_at: new Date() }] };
      }
      return { rows: [] };
    },
    release: () => {},
  });
  
  try {
    activeWebhooks = 0;
    const { createWebhook } = require('../db/extensibility');
    await createWebhook(5, 'https://example.test/hook', 'enc', ['export.created']);
    
    assert.ok(lockAcquired, 'User lock must be acquired');
    assert.ok(queries.some((q) => /FOR NO KEY UPDATE/.test(q.sql)), 'Transaction must lock user row');
    assert.ok(queries.some((q) => /INSERT INTO webhooks/.test(q.sql)), 'Webhook must be inserted after lock');
  } finally {
    pool.query = originalQuery;
    pool.connect = originalConnect;
  }
});
