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
