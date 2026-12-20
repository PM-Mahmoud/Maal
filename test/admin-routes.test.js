'use strict';
// The admin pages behind the gate: password, session limits, headers, log.
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const session = require('express-session');
const { IDLE_MS, MAX_MS, hasAdminSession } = require('../lib/admin-session');

const PASSWORD = 'local-test-admin';

async function start(t, { email = 'admin@example.com' } = {}) {
  const previous = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD, ADMIN_EMAILS: process.env.ADMIN_EMAILS };
  process.env.ADMIN_PASSWORD = PASSWORD;
  process.env.ADMIN_EMAILS = 'admin@example.com';
  t.after(() => { for (const [k, v] of Object.entries(previous)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

  const events = [];
  const mails = [];
  t.mock.method(require('../lib/security-events'), 'record', (_req, type, d) => { events.push([type, d.actor]); });
  t.mock.method(require('../services/email'), 'sendEmail', async (m) => { mails.push(m); });
  t.mock.method(require('../db/operational-resilience'), 'listOpenAlerts', async () => []);

  const who = { email };
  const store = new session.MemoryStore();
  const app = express();
  app.use((_req, res, next) => { res.locals.cspNonce = 'test-nonce'; next(); });
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'local-test-session', resave: false, saveUninitialized: false, store }));
  app.use((req, _res, next) => { req.adminAccessEmail = who.email; next(); });
  // Each test gets its own copy, so the password limiter starts empty.
  for (const m of ['../routes/admin', '../lib/rate-limiters']) delete require.cache[require.resolve(m)];
  app.get('/seed', (req, res) => { req.session.isAdmin = true; res.end(); });
  app.use(require('../routes/admin'));
  const server = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const get = (path, headers = {}) => fetch(url + path, { headers, redirect: 'manual' });
  const login = (password, headers = {}) => fetch(`${url}/admin/login`, { method: 'POST', body: new URLSearchParams({ password }), headers, redirect: 'manual' });
  const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0];
  return { get, login, cookieOf, events, mails, who, store };
}

const asksForPassword = async (res) => /action="\/admin\/login"/.test(await res.text());

test('sign-in starts a new session, is recorded with the person, and emails the admins', async (t) => {
  const { get, login, cookieOf, events, mails } = await start(t);
  const before = cookieOf(await get('/seed'));
  assert.ok(await asksForPassword(await get('/admin/operations', { Cookie: before })), 'an old isAdmin session no longer counts');
  const res = await login(PASSWORD, { Cookie: before });
  const cookie = cookieOf(res);
  assert.equal(res.headers.get('location'), '/admin');
  assert.notEqual(cookie, before, 'session id changes at sign-in');
  assert.deepEqual(await (await get('/admin/operations', { Cookie: cookie })).json(), { alerts: [] });
  assert.ok(await asksForPassword(await get('/admin/operations', { Cookie: before })));
  assert.deepEqual(events, [['admin_sign_in', 'admin@example.com']]);
  assert.equal(mails.length, 1);
  assert.match(mails[0].subject, /New sign-in/);
  assert.ok(!JSON.stringify(mails).includes(PASSWORD));
});

test('the password is not accepted over HTTP Basic', async (t) => {
  const { get } = await start(t);
  const res = await get('/admin/operations', { Authorization: `Basic ${Buffer.from(`admin:${PASSWORD}`).toString('base64')}` });
  assert.ok(await asksForPassword(res));
  assert.equal(res.headers.get('set-cookie'), null);
});

test('five password tries in 15 minutes, then even the right one is refused', async (t) => {
  const { login, events } = await start(t);
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).headers.get('location'), '/admin?error=1');
  const res = await login(PASSWORD);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(events.length, 5);
});

test('a session belongs to the person who signed in', async (t) => {
  const { get, login, cookieOf, who } = await start(t);
  const Cookie = cookieOf(await login(PASSWORD));
  who.email = 'other@example.com';
  assert.ok(await asksForPassword(await get('/admin/operations', { Cookie })));
});

test('a session ends after 15 idle minutes and 8 hours in total', () => {
  const at = 1_800_000_000_000;
  const req = (startedAt, seenAt) => ({ session: { admin: { email: null, startedAt, seenAt } } });
  const active = req(at, at);
  assert.equal(hasAdminSession(active, at + IDLE_MS - 1), true);
  assert.equal(active.session.admin.seenAt, at + IDLE_MS - 1, 'use extends the idle limit');
  assert.equal(hasAdminSession(active, at + 2 * IDLE_MS), false);
  assert.equal(active.session.admin, undefined);
  assert.equal(hasAdminSession(req(at, at + MAX_MS - 1), at + MAX_MS), false);
  assert.equal(hasAdminSession({ session: {} }), false);
});

test('admin pages are never cached, indexed or framed, and run no inline handlers', async (t) => {
  const { get } = await start(t);
  const res = await get('/admin');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-test-nonce';/);
  assert.match(csp, /frame-ancestors 'none'/);
  const source = require('node:fs').readFileSync(require.resolve('../routes/admin'), 'utf8');
  assert.ok(!/\son(click|submit|change)=/.test(source), 'the CSP blocks inline handlers');
});

test('signing out ends the session and the Cloudflare sign-in, and other sites cannot trigger it', async (t) => {
  const { get, login, cookieOf, store } = await start(t);
  const Cookie = cookieOf(await login(PASSWORD));
  assert.equal((await get('/admin/logout', { Cookie, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await get('/admin/logout', { Cookie })).headers.get('location'), '/cdn-cgi/access/logout');
  assert.equal(Object.keys(store.sessions).length, 0);
});
