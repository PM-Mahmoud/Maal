'use strict';

// Aikido resource-consumption follow-ups: public forms, exports and imports
// are rate limited, and the webhook DNS preflight respects the delivery
// deadline.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const express = require('express');
const session = require('express-session');
const limiters = require('../lib/rate-limiters');
const { postWebhook } = require('../lib/webhook-http');

function handlersFor(router, method, routePath) {
  const layer = router.stack.find(({ route }) => route?.path === routePath && route.methods[method]);
  assert.ok(layer, `${method.toUpperCase()} ${routePath} not found`);
  return layer.route.stack.map((s) => s.handle);
}

test('admin Basic and form sign-in share a budget without limiting session access', async (t) => {
  const previousPassword = process.env.ADMIN_PASSWORD;
  const password = 'local-test-admin';
  process.env.ADMIN_PASSWORD = password;
  t.after(() => {
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
  });
  t.mock.method(require('../lib/security-events'), 'record', () => {});
  const listAlerts = t.mock.method(require('../db/operational-resilience'), 'listOpenAlerts', async () => []);

  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'local-test-session', resave: false, saveUninitialized: false }));
  app.use(require('../routes/admin'));
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const basic = pass => fetch(`${url}/admin/operations`, {
    headers: { Authorization: `Basic ${Buffer.from(`admin:${pass}`).toString('base64')}` },
  });
  const form = pass => fetch(`${url}/admin/login`, {
    method: 'POST', body: new URLSearchParams({ password: pass }), redirect: 'manual',
  });

  const signedIn = await basic(password);
  assert.deepEqual(await signedIn.json(), { alerts: [] });
  const cookie = signedIn.headers.get('set-cookie').split(';')[0];
  for (let attempt = 0; attempt < 4; attempt++) {
    assert.equal((await form('incorrect')).headers.get('location'), '/admin?error=1');
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.match(await (await basic('incorrect')).text(), /action="\/admin\/login"/);
  }
  for (const response of [await basic(password), await form(password)]) {
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  assert.equal(listAlerts.mock.callCount(), 1);

  const prompt = await fetch(`${url}/admin/operations`);
  assert.match(await prompt.text(), /action="\/admin\/login"/);
  const existingSession = await fetch(`${url}/admin/operations`, { headers: { Cookie: cookie } });
  assert.deepEqual(await existingSession.json(), { alerts: [] });
});

test('exports and statement imports are rate limited', () => {
  const api = require('../routes/api');
  assert.ok(handlersFor(api, 'post', '/v1/financial-export').includes(limiters.dataExportLimiter));
  assert.ok(handlersFor(api, 'get', '/v1/collaboration/shared/:ownerUserId/tax-export').includes(limiters.dataExportLimiter));
  assert.ok(handlersFor(api, 'post', '/v1/wealth/import-statement').includes(limiters.importLimiter));
  assert.ok(handlersFor(api, 'get', '/v1/data-export').includes(limiters.dataExportLimiter));
});

test('data portability is limited, audited and same-origin gated like the other exports', () => {
  const api = require('../routes/api');
  const { requireSameOriginIntent } = require('../lib/security-headers');
  for (const method of ['get', 'post']) {
    const handlers = handlersFor(api, method, '/v1/data-portability');
    assert.ok(handlers.includes(limiters.dataExportLimiter), `${method} lacks dataExportLimiter`);
    assert.ok(handlers.includes(limiters.attachTokenPrincipal), `${method} lacks attachTokenPrincipal`);
    assert.equal(handlers.length, 5 - (method === 'post' ? 1 : 0), `${method} middleware chain`);
  }
  assert.ok(handlersFor(api, 'get', '/v1/data-portability').includes(requireSameOriginIntent));
  // The gate refuses a cross-site navigation before any export work starts.
  let status;
  const res = { status(code) { status = code; return this; }, type() { return this; }, send() {} };
  requireSameOriginIntent({ get: (h) => (h === 'Sec-Fetch-Site' ? 'cross-site' : undefined) }, res, () => assert.fail('passed'));
  assert.equal(status, 403);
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

// Rate limits allow several requests in a window; these two must also not run
// in parallel, or one account can hold the whole ten-connection pool.
function gateHarness(options) {
  const { inFlightGate } = require('../lib/in-flight-gate');
  const finish = [];
  const gated = inFlightGate(() => new Promise((resolve, reject) => finish.push({ resolve, reject })), { message: 'busy', ...options });
  const call = (userId) => {
    const out = { status: 200 };
    const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
    out.done = gated({ session: { userId } }, res);
    return out;
  };
  return { call, finish };
}

test('the in-flight gate allows one job per user and frees the slot even after a failure', async () => {
  const { call, finish } = gateHarness({ total: 5 });
  const first = call(1);
  assert.equal(call(1).status, 429);
  assert.equal(call('1').status, 429, 'same user, whatever the id type');
  const other = call(2);
  assert.equal(other.status, 200);
  finish[0].reject(new Error('boom'));
  await assert.rejects(first.done, /boom/);
  const again = call(1);
  assert.equal(again.status, 200);
  finish[1].resolve(); finish[2].resolve();
  await Promise.all([other.done, again.done]);
});

test('the in-flight gate caps all users together and lets signed-out requests reach the 401', async () => {
  const { call, finish } = gateHarness({ total: 2 });
  const jobs = [call(1), call(2)];
  const refused = call(3);
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.body, { error: 'busy' });
  finish.forEach((f) => f.resolve());
  await Promise.all(jobs.map((j) => j.done));
  assert.equal(call(3).status, 200);
  call(undefined);
  assert.equal(finish.length, 4, 'the handler itself answers signed-out requests');
});

test('statement imports and data exports both refuse a second parallel request', async (t) => {
  const pool = require('../db/pool');
  const api = require('../routes/api');
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  t.mock.method(console, 'error', () => {});
  t.mock.method(pool, 'connect', () => blocked.then(() => { throw new Error('no database in tests'); }));
  t.mock.method(pool, 'query', () => blocked.then(() => { throw new Error('no database in tests'); }));
  const csv = 'Name,Units,Market Value\nETF,1,2';
  for (const [method, route, body] of [
    ['post', '/v1/wealth/import-statement', { kind: 'brokerage', as_of: '2026-08-07', csv }],
    ['get', '/v1/data-export', {}],
  ]) {
    const handle = handlersFor(api, method, route).at(-1);
    const run = () => {
      const out = { status: 200 };
      const res = { status(c) { out.status = c; return this; }, json() { return this; }, set() { return this; }, send() { return this; } };
      out.done = handle({ session: { userId: 77 }, body }, res);
      return out;
    };
    const first = run();
    assert.equal(run().status, 429, route);
    t.after(() => first.done);
  }
  release();
});
