'use strict';

// Aikido resource-consumption follow-ups: public forms, exports and imports
// are rate limited, and the webhook DNS preflight respects the delivery
// deadline.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const limiters = require('../lib/rate-limiters');
const { postWebhook } = require('../lib/webhook-http');

function handlersFor(router, method, routePath) {
  const layer = router.stack.find(({ route }) => route?.path === routePath && route.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${routePath} not found`);
  return layer.route.stack.map((s) => s.handle);
}

test('exports and statement imports are rate limited', () => {
  const api = require('../routes/api');
  assert.ok(handlersFor(api, 'post', '/v1/financial-export').includes(limiters.dataExportLimiter));
  assert.ok(handlersFor(api, 'get', '/v1/collaboration/shared/:ownerUserId/tax-export').includes(limiters.dataExportLimiter));
  assert.ok(handlersFor(api, 'post', '/v1/wealth/import-statement').includes(limiters.importLimiter));
  assert.ok(handlersFor(api, 'get', '/v1/data-export').includes(limiters.dataExportLimiter));
});

test('the waitlist form is rate limited', () => {
  const waitlist = require('../routes/waitlist');
  assert.ok(handlersFor(waitlist, 'post', '/').includes(limiters.formLimiter));
});

test('the contact form is rate limited and caps field lengths', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /app\.post\('\/contact', require\('\.\/lib\/rate-limiters'\)\.formLimiter/);
  assert.match(server, /clip\(req\.body\.message, 5000\)/);
});

test('/health caches its database ping', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /HEALTH_DB_CACHE_MS = 5000/);
  assert.match(server, /const dbOk = await healthDbOk\(\);/);
});

test('a hanging webhook DNS lookup gives up when delivery is aborted', async () => {
  const controller = new AbortController();
  const hanging = () => new Promise(() => {});
  const started = Date.now();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    () => postWebhook('https://hooks.example.com/maal', { method: 'POST', headers: {}, body: '{}', signal: controller.signal }, { lookup: hanging }),
    /aborted/,
  );
  assert.ok(Date.now() - started < 1000, 'should not wait for DNS');
});
