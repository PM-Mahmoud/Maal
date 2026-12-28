'use strict';
// A tab opened by one member must not keep showing, loading or saving once
// someone else signs in to the same browser.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const refuse = require('../lib/account-switch');

function request({ userId, header, body, type = 'json', method = 'POST', query = {} } = {}) {
  const out = { headers: {} };
  const req = {
    session: userId === undefined ? {} : { userId },
    body, method, query,
    get: (name) => (name === refuse.MEMBER_HEADER ? header : undefined),
    is: (t) => (t === type ? t : false),
  };
  const res = {
    set(k, v) { out.headers[k] = v; return res; },
    status(s) { out.status = s; return res; },
    json(b) { out.body = b; return res; },
    redirect(s, to) { out.status = s; out.to = to; return res; },
  };
  refuse(req, res, () => { out.passed = true; });
  return out;
}

test('server: a tab of the signed-in member passes, whatever type the id is', () => {
  assert.ok(request({ userId: 7, header: '7' }).passed);
  assert.ok(request({ userId: '7', header: '7' }).passed);
});

test('server: a request that names no member, or has no sign-in, is left to its route', () => {
  assert.ok(request({ userId: 7 }).passed);
  assert.ok(request({ header: '7' }).passed);
});

test('server: a tab of another member is refused', () => {
  const out = request({ userId: 8, header: '7' });
  assert.equal(out.passed, undefined);
  assert.equal(out.status, 409);
  assert.equal(out.body.code, 'account_changed');
  assert.equal(out.headers[refuse.CHANGED_HEADER], '1');
  assert.equal(out.headers['Cache-Control'], 'no-store');
});

test('server: the checkout form of another member goes to the log-in page, not to Stripe', () => {
  const form = (hm_member) => request({ userId: 8, body: { hm_member }, type: 'urlencoded' });
  assert.deepEqual([form('7').status, form('7').to], [303, '/login']);
  assert.ok(form('8').passed);
  assert.ok(form('').passed);
  assert.ok(form(['7']).passed, 'a malformed field is ignored, not a crash');
});

test('server: the bank-connect link of another member goes to the log-in page', () => {
  const link = (hm_member) => request({ userId: 8, method: 'GET', query: { hm_member } });
  assert.deepEqual([link('7').status, link('7').to], [303, '/login']);
  assert.ok(link('8').passed);
  assert.ok(link(['7']).passed);
});

test('server: the check runs after the session and before the routes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const at = (s) => { const i = src.indexOf(s); assert.notEqual(i, -1, s); return i; };
  assert.ok(at("require('./lib/session-credentials')") < at("require('./lib/account-switch')"));
  assert.ok(at("require('./lib/account-switch')") < at("require('./routes/auth')"));
});

// ── Browser half ────────────────────────────────────────────────────────────

async function tab({ respond = () => new Response('{}'), storage = true } = {}) {
  const { createAccountGuard } = await import('../client/src/lib/account-guard.mjs');
  const listeners = {};
  const on = (type, fn) => { (listeners[type] ||= []).push(fn); };
  const calls = [];
  const store = {};
  const win = {
    location: { href: 'https://app.example.com/goals', origin: 'https://app.example.com', went: [], replace(to) { this.went.push(to); }, reload() { this.went.push('reload'); } },
    document: { documentElement: { style: {} }, visibilityState: 'visible', addEventListener: on },
    addEventListener: on,
    fetch: async (url, init) => { calls.push({ url, member: new Headers(init?.headers).get('X-HM-Member'), init }); return respond(url); },
  };
  Object.defineProperty(win, 'localStorage', { get() {
    if (!storage) throw new Error('storage off');
    return { setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  } });
  const guard = createAccountGuard(win);
  guard.install();
  const fire = (type, e = {}) => { for (const fn of listeners[type] || []) fn(e); return new Promise((r) => setImmediate(r)); };
  const hidden = () => win.document.documentElement.style.display === 'none';
  return { win, guard, calls, store, fire, hidden };
}

test('tab: another member signing in hides the page at once and goes to log-in', async () => {
  const t = await tab();
  t.guard.signedInAs(1);
  assert.equal(t.store['hm-account'], '1');
  void t.fire('storage', { key: 'hm-account', newValue: '2' });
  assert.ok(t.hidden(), 'hidden before anything else runs');
  assert.deepEqual(t.win.location.went, ['/login']);
});

test('tab: signing out elsewhere does the same; the same member again changes nothing', async () => {
  const t = await tab();
  t.guard.signedInAs(1);
  await t.fire('storage', { key: 'hm-account', newValue: '1' });
  await t.fire('storage', { key: 'hm-theme', newValue: 'dark' });
  assert.ok(!t.hidden());
  await t.fire('storage', { key: 'hm-account', newValue: null });
  assert.ok(t.hidden());
});

test('tab: a page with no member (public pages) never moves', async () => {
  const t = await tab();
  await t.fire('storage', { key: 'hm-account', newValue: '2' });
  await t.fire('focus');
  assert.deepEqual([t.win.location.went, t.calls], [[], []]);
});

test('tab: requests name the member, only to our own server, and keep their own headers', async () => {
  const t = await tab();
  await t.win.fetch('/api/me');
  t.guard.signedInAs(1);
  await t.win.fetch('/api/v1/goals', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  await t.win.fetch('https://elsewhere.example.org/x');
  await t.win.fetch('//elsewhere.example.org/x');
  assert.deepEqual(t.calls.map((c) => c.member), [null, '1', null, null]);
  assert.equal(new Headers(t.calls[1].init.headers).get('Content-Type'), 'application/json');
  assert.equal(t.calls[1].init.method, 'POST');
});

test('tab: a refused request takes the tab to log-in; an ordinary 409 does not', async () => {
  let changed = false;
  const t = await tab({ respond: () => new Response('{}', { status: 409, headers: changed ? { 'X-HM-Account-Changed': '1' } : {} }) });
  t.guard.signedInAs(1);
  assert.equal((await t.win.fetch('/api/v1/goals')).status, 409);
  assert.ok(!t.hidden());
  changed = true;
  let settled = false;
  t.win.fetch('/api/v1/goals').then(() => { settled = true; });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(t.hidden());
  assert.equal(settled, false, 'the page shows no error on its way out');
});

test('tab: returning to it asks the server, also with storage off', async () => {
  let me = { id: 1 };
  const t = await tab({ storage: false, respond: () => (me ? Response.json(me) : new Response('', { status: 401 })) });
  t.guard.signedInAs('1');
  await t.fire('focus');
  assert.ok(!t.hidden());
  me = { id: 2 };
  await t.fire('pageshow', { persisted: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(t.hidden());

  me = null;
  const u = await tab({ storage: false, respond: () => new Response('', { status: 401 }) });
  u.guard.signedInAs('1');
  await u.fire('focus');
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(u.hidden());
});

test('tab: a server fault or no connection does not log anyone out', async () => {
  for (const respond of [() => new Response('', { status: 500 }), () => { throw new Error('offline'); }]) {
    const t = await tab({ respond });
    t.guard.signedInAs(1);
    await t.fire('focus');
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(!t.hidden());
  }
});

test('tab: after its own log-out, a late save still names the old member', async () => {
  const t = await tab();
  t.guard.signedInAs(1);
  t.guard.signedOut();
  assert.equal(t.store['hm-account'], undefined);
  await t.win.fetch('/api/v1/goals', { method: 'DELETE', keepalive: true });
  assert.equal(t.calls[0].member, '1');
  await t.fire('focus');
  assert.equal(t.calls.length, 1, 'no more checks while it leaves');
});

test('tab: Back to a page from before the log-out loads it again', async () => {
  const t = await tab();
  t.guard.signedInAs(1);
  t.guard.signedOut();
  await t.fire('pageshow', { persisted: false });
  assert.deepEqual(t.win.location.went, []);
  await t.fire('pageshow', { persisted: true });
  assert.deepEqual(t.win.location.went, ['reload']);
});

test('tab: the unsaved-changes prompt is skipped only when the account has changed', async () => {
  const t = await tab();
  t.guard.signedInAs(1);
  let stopped = 0;
  const e = { stopImmediatePropagation() { stopped += 1; } };
  await t.fire('beforeunload', e);
  assert.equal(stopped, 0);
  t.guard.leave();
  await t.fire('beforeunload', e);
  assert.equal(stopped, 1);
});

test('requests that skip fetch name their member too, and the log-in form signals the other tabs', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  assert.match(read('client/src/components/maal/vault/api.ts'), /setRequestHeader\(MEMBER_HEADER/);
  assert.match(read('client/src/components/maal/checkout/CheckoutPage.tsx'), new RegExp(`name="${refuse.FIELD}"`));
  assert.match(read('public/js/hm-auth.js'), /#login-form\[data-signed-out\]'\)\) \{ try \{ localStorage\.removeItem\('hm-account'\)/);
  assert.match(read('client/src/components/maal/accounts/bankFeeds.ts'), /query\.set\("hm_member", member\)/);
  assert.match(read('routes/auth.js'), /signedOut: !req\.session\.userId/);
});
