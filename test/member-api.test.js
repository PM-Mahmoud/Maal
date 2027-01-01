'use strict';
// GET /api/v1/membership and POST /api/v1/feedback (routes/member-api.js): the
// iPhone app's way to two website addresses. Runs the real key check, the real
// handlers and the real billing router; only the pool and key lookup are faked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, beforeEach, after } = require('node:test');
const { EventEmitter } = require('node:events');
const express = require('express');

for (const key of ['STRIPE_SECRET_KEY', 'FEEDBACK_EMAIL', 'RESEND_API_KEY']) delete process.env[key];

const PLANS = { 7: 'member', 8: 'free', 9: 'free' };
let queries; let saved; let broken;
global.__maalPool = {
  on() {},
  async query(sql, params = []) {
    queries.push({ sql: String(sql), params });
    if (broken) throw new Error('down');
    if (/INSERT INTO feedback/.test(sql)) { saved.push(params); return { rows: [], rowCount: 1 }; }
    if (/FROM users WHERE id = \$1/.test(sql)) return { rows: params[0] in PLANS ? [{ id: params[0], plan: PLANS[params[0]], stripe_customer_id: null }] : [] };
    return { rows: [], rowCount: 0 };
  },
};

const appSignIn = require('../lib/app-sign-in');
const billing = require('../routes/billing');
const memberApi = require('../routes/member-api');

const KEYS = { 7: `hmapp_${'a'.repeat(43)}`, 8: `hmapp_${'b'.repeat(43)}`, 9: `hmapp_${'c'.repeat(43)}` };
const db = {
  async findByKey(keyHash) {
    const id = Object.keys(KEYS).find((k) => appSignIn.hash(KEYS[k]) === keyHash);
    return id ? { id, userId: Number(id), credentialVersion: 0, email: 'member@example.invalid', name: 'Test Member', provider: 'credentials', emailVerified: true } : null;
  },
};

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(appSignIn.createAttachAppSignIn({ db }));
// Stands in for the cookie session: signed out, unless the test names a member.
app.use((req, _res, next) => {
  if (!req.session) req.session = req.get('x-test-website-member') ? { userId: Number(req.get('x-test-website-member')) } : {};
  next();
});
app.use('/billing', billing);
app.use('/', require('../routes/feedback'));
app.use('/api', memberApi);
const server = app.listen(0, '127.0.0.1');
after(() => server.close());

const call = (method, url, { key, website, body } = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, {
  method, redirect: 'manual',
  headers: {
    'Content-Type': 'application/json',
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
    ...(website ? { 'x-test-website-member': String(website) } : {}),
  },
  body: body === undefined ? undefined : JSON.stringify(body),
});

beforeEach(() => { process.env.APP_SIGN_IN = 'on'; queries = []; saved = []; broken = false; });

test('signed out, or with an unknown key: 401 JSON and the database is never asked', async () => {
  for (const key of [undefined, `hmapp_${'z'.repeat(43)}`, 'nonsense']) {
    for (const [method, url, body] of [['GET', '/api/v1/membership'], ['POST', '/api/v1/feedback', { message: 'Hello', page: '/app' }]]) {
      const r = await call(method, url, { key, body });
      assert.equal(r.status, 401, `${method} ${url}`);
      assert.deepEqual(Object.keys(await r.json()).filter((k) => k !== 'code'), ['error']);
    }
  }
  assert.deepEqual(queries, []);
  assert.deepEqual(saved, []);
});

test('membership: each key reads its own member, whatever id the request names', async () => {
  const mine = await (await call('GET', '/api/v1/membership?id=7&user_id=7&userId=7', { key: KEYS[8] })).json();
  assert.equal(mine.paid, false);
  assert.ok(queries.length > 0 && queries.every((q) => q.params.length === 1 && q.params[0] === 8));

  const theirs = await call('GET', '/api/v1/membership', { key: KEYS[7] });
  assert.equal(theirs.status, 200);
  assert.equal(theirs.headers.get('cache-control'), 'no-store');
  assert.equal((await theirs.json()).paid, true);
});

test('membership: the app and the website get the same answer, with the fields the app reads', async () => {
  const inApp = await (await call('GET', '/api/v1/membership', { key: KEYS[7] })).json();
  const onWebsite = await (await call('GET', '/billing/membership', { website: 7 })).json();
  assert.deepEqual(inApp, onWebsite);
  // Buying in the app is off unless APP_STORE_BILLING=on.
  assert.deepEqual(inApp.appStore, { available: false, canBuy: false, accountToken: null, productIds: null });
  assert.deepEqual(Object.keys(inApp).sort(), ['appStore', 'coveredByFamily', 'endedOn', 'endsOn', 'hasBilling', 'interval', 'legacy', 'managedBy', 'memberSince', 'paid', 'pastDue', 'paymentMethod', 'plan', 'price', 'renewsOn', 'switchTo', 'switchingTo']);
});

test('feedback: saved for the key’s own member, with the website’s checks', async () => {
  const body = { message: `  ${'x'.repeat(5000)}`, page: `support:${'p'.repeat(300)}`, user_id: 7, userId: 7 };
  const r = await call('POST', '/api/v1/feedback', { key: KEYS[8], body });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 8);
  assert.equal(saved[0][1].length, 4000);
  assert.equal(saved[0][2].length, 200);

  for (const message of ['', '   ', undefined, { toString: 1 }, ['Hello']]) {
    const empty = await call('POST', '/api/v1/feedback', { key: KEYS[8], body: { message } });
    assert.equal(empty.status, 400);
    assert.deepEqual(await empty.json(), { error: 'Tell us a little more first.' });
  }
  assert.equal(saved.length, 1);
});

test('feedback: 10 saved messages an hour per member, app and website together', async () => {
  // A blank message isn't saved, so it doesn't use one up.
  for (let i = 0; i < 12; i++) assert.equal((await call('POST', '/api/v1/feedback', { key: KEYS[9], body: { message: ' ' } })).status, 400);
  for (let i = 0; i < 5; i++) {
    assert.equal((await call('POST', '/api/v1/feedback', { key: KEYS[9], body: { message: 'Hello' } })).status, 200);
    assert.equal((await call('POST', '/feedback', { website: 9, body: { message: 'Hello' } })).status, 200);
  }
  for (const [url, who] of [['/api/v1/feedback', { key: KEYS[9] }], ['/feedback', { website: 9 }]]) {
    const refused = await call('POST', url, { ...who, body: { message: 'One more' } });
    assert.equal(refused.status, 429, url);
    assert.ok(Number(refused.headers.get('retry-after')) > 0);
    assert.match((await refused.json()).error, /try again in an hour/);
  }
  assert.equal(saved.length, 10);
  // Requests the caller cuts short are saved all the same, so they count too.
  const { feedbackHandlers } = require('../routes/feedback');
  const limiter = feedbackHandlers[feedbackHandlers.length - 2];
  let passed = 0;
  for (let i = 0; i < 12; i++) {
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {}, getHeader() {}, status() { return this; }, send() {}, json() {},
    });
    await limiter({ session: { userId: 10 }, headers: {}, ip: '127.0.0.1', app: { get() {} } }, res, () => { passed += 1; });
    res.emit('close');
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(passed, 10);
  // Someone else, and a signed-out caller, are answered as usual.
  assert.equal((await call('POST', '/api/v1/feedback', { key: KEYS[8], body: { message: 'Hello' } })).status, 200);
  assert.equal((await call('POST', '/api/v1/feedback', { body: { message: 'Hello' } })).status, 401);
});

test('a database fault is a plain 500 on both', async (t) => {
  t.mock.method(console, 'error', () => {});
  broken = true;
  const read = await call('GET', '/api/v1/membership', { key: KEYS[7] });
  assert.equal(read.status, 500);
  assert.deepEqual(await read.json(), { error: 'Could not load your membership details.' });
  const send = await call('POST', '/api/v1/feedback', { key: KEYS[7], body: { message: 'Hello' } });
  assert.equal(send.status, 500);
  assert.deepEqual(await send.json(), { error: 'Could not save feedback.' });
});

test('the old addresses still answer the website, and still refuse the app’s key', async () => {
  const signedOut = await call('GET', '/billing/membership');
  assert.equal(signedOut.status, 302);
  assert.match(signedOut.headers.get('location'), /^\/login/);
  assert.equal((await call('POST', '/feedback', { website: 7, body: { message: 'Hello' } })).status, 200);
  assert.equal(saved[0][0], 7);

  assert.equal((await call('GET', '/billing/membership', { key: KEYS[7] })).status, 302);
  assert.equal((await call('POST', '/feedback', { key: KEYS[7], body: { message: 'Hello' } })).status, 401);
  assert.equal(saved.length, 1);
});

test('no payment action is reachable with the app’s key', async () => {
  // Only these two are served, and routes/billing.js is mounted once, outside /api.
  const served = memberApi.stack.flatMap((l) => Object.keys(l.route.methods).map((m) => `${m} ${l.route.path}`));
  assert.deepEqual(served.sort(), ['get /v1/membership', 'post /v1/feedback']);
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const mounts = source.split('\n').filter((l) => /app\.use\(.*routes\/billing'/.test(l));
  assert.deepEqual(mounts.map((l) => l.trim()), ["app.use('/billing', require('./routes/billing'));"]);
  // The two are really mounted, ahead of the generic /v1/:table handlers.
  const at = source.indexOf("\napp.use('/api', require('./routes/member-api'));");
  assert.ok(at > 0 && at < source.indexOf("\napp.use('/api', require('./routes/api'));"));

  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    for (const url of ['/api/v1/membership', '/api/v1/membership/', '/API/V1/Membership', '/api/v1/membership/cancel']) {
      const r = await call(method, url, { key: KEYS[7], body: {} });
      assert.equal(r.status, 403, `${method} ${url}`);
      assert.equal((await r.json()).code, 'website_only');
    }
  }

  // Every other billing route, at its own address and under /api.
  const actions = billing.stack.filter((l) => l.route && !['/membership', '/webhook', '/offer'].includes(l.route.path))
    .flatMap((l) => Object.keys(l.route.methods).map((m) => [m.toUpperCase(), l.route.path]));
  for (const name of ['/checkout', '/cancel', '/reactivate', '/switch', '/downgrade', '/portal']) {
    assert.ok(actions.some(([, p]) => p === name), `${name} is checked`);
  }
  for (const [method, p] of actions) {
    const body = method === 'GET' ? undefined : {};
    const own = await call(method, `/billing${p}`, { key: KEYS[7], body });
    assert.ok(own.status === 401 || /^\/login/.test(own.headers.get('location') || ''), `${method} /billing${p} ${own.status}`);
    for (const prefix of ['/api', '/api/v1', '/api/billing', '/api/v1/billing']) {
      assert.equal((await call(method, prefix + p, { key: KEYS[7], body })).status, 404, `${method} ${prefix}${p}`);
    }
  }
  assert.deepEqual(queries, []);
});
