'use strict';
// iPhone app log-in (lib/app-sign-in.js, routes/app-sign-in*.js) through a real
// Express app with the real security headers and cookie sessions. Only the
// database module is faked; test/app-sign-in-db.test.js runs its SQL.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test, beforeEach, after } = require('node:test');
const express = require('express');
const session = require('express-session');

let versions = { 7: 0 };
global.__maalPool = { query: async (_sql, [id]) => ({ rows: id in versions ? [{ credential_version: versions[id] }] : [] }), on() {} };

const appSignIn = require('../lib/app-sign-in');
const sessionCookie = require('../lib/session-cookie');
const { createAppSignInRouter } = require('../routes/app-sign-in');
const { createAppSignInApiRouter } = require('../routes/app-sign-in-api');

const VERIFIER = 'v'.repeat(64);
const CHALLENGE = appSignIn.challengeFor(VERIFIER);
const STATE = 's'.repeat(43);
const START = `/login/iphone?code_challenge=${CHALLENGE}&state=${STATE}`;

let codes; let signIns; let events; let store;
const db = {
  async issueCode(c) { if (!store.sessions[c.sessionId]) return false; codes = codes.filter((x) => x.userId !== c.userId).concat(c); return true; },
  async redeemCode({ codeHash, challenge, keyHash, deviceName }) {
    const code = codes.find((c) => c.codeHash === codeHash);
    codes = codes.filter((c) => c !== code);
    if (!code || code.challenge !== challenge) return null;
    const row = { id: String(signIns.length + 1), userId: code.userId, keyHash, deviceName, credentialVersion: code.credentialVersion };
    signIns.push(row);
    return { id: row.id, userId: row.userId };
  },
  async findByKey(keyHash) {
    if (db.broken) throw new Error('down');
    const s = signIns.find((x) => x.keyHash === keyHash);
    return s ? { id: s.id, userId: s.userId, credentialVersion: s.credentialVersion, email: 'member@example.invalid', name: 'Test Member', provider: 'credentials', emailVerified: true } : null;
  },
  async listForUser(userId) { return signIns.filter((s) => s.userId === userId).map((s) => ({ id: s.id, device_name: s.deviceName, created_at: 'a', last_used_at: 'b' })); },
  async remove(userId, id) { const before = signIns.length; signIns = signIns.filter((s) => !(s.id === id && s.userId === userId)); return signIns.length < before; },
};
const pass = (_req, _res, next) => next();

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
require('../lib/security-headers').applySecurityHeaders(app);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(appSignIn.createAttachAppSignIn({ db }));
store = new session.MemoryStore();
app.use(session({ name: sessionCookie.name, secret: 'test-only', resave: false, saveUninitialized: false, store }));
app.use(require('../lib/session-credentials'));
app.get('/test-login/:id', (req, res) => {
  const next = appSignIn.resumePath(req);
  req.session.regenerate(() => {
    Object.assign(req.session, { userId: Number(req.params.id), credentialVersion: 0, name: 'Test Member', email: 'member@example.invalid' });
    req.session.save(() => res.json({ next }));
  });
});
app.use(createAppSignInRouter({ db, limiter: pass }));
app.use('/api', createAppSignInApiRouter({ db, limiter: pass, securityEvents: { record: (_req, type, d) => events.push([type, d.userId, d.method]) } }));
const whoami = (req, res) => res.json({ userId: (req.session && req.session.userId) || null });
app.all(['/api/v1/whoami', '/admin', '/billing/x', '/api/auth/login', '/api/v1/api-tokens', '/api/v1/security/2fa/start'], whoami);
// Mounted like server.js does it.
const mounted = express.Router();
mounted.post(['/v1/api-tokens', '/v1/webhooks', '/v1/security/2fa/start', '/auth/login', '/v1/collaboration/grants', '/v1/partners/x/consents'], whoami);
mounted.get(['/v1/admin/partners', '/v1/collaboration/grants'], whoami);
mounted.all('/v1/collaboration/{*rest}', whoami);
app.use('/api', mounted);
app.post('/api/v1/leave', (req, res) => req.session.destroy(() => res.json({ left: req.session === undefined })));

const server = app.listen(0);
after(() => server.close());
const base = () => `http://127.0.0.1:${server.address().port}`;

beforeEach(() => {
  process.env.APP_SIGN_IN = 'on';
  codes = []; signIns = []; events = []; versions = { 7: 0, 8: 0 }; db.broken = false;
});

function browser() {
  let cookie = '';
  return async (url, { method = 'GET', form, headers = {} } = {}) => {
    const r = await fetch(base() + url, {
      method, redirect: 'manual',
      headers: { ...(cookie ? { cookie } : {}), ...(method === 'GET' ? {} : { 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers },
      body: method === 'GET' ? undefined : new URLSearchParams(form || {}).toString(),
    });
    const set = r.headers.getSetCookie()[0];
    if (set) cookie = set.split(';')[0];
    return r;
  };
}
const post = (url, body, headers = {}) => fetch(base() + url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}) });
const bearer = (key) => ({ Authorization: `Bearer ${key}` });

async function getCode(go = browser(), userId = 7) {
  await go(START);
  await go(`/test-login/${userId}`);
  await go(START);
  const r = await go('/login/iphone', { method: 'POST', form: { member: String(userId) } });
  assert.equal(r.status, 303);
  return new URL(r.headers.get('location'));
}
async function getKey(userId = 7) {
  const code = (await getCode(browser(), userId)).searchParams.get('code');
  return (await (await post('/api/app-sign-in/token', { code, code_verifier: VERIFIER, device_name: 'iPhone 18 Pro' })).json()).key;
}

test('the whole log-in: browser, code, key, then data', async () => {
  const go = browser();
  const signedOut = await go(START);
  assert.equal(signedOut.headers.get('location'), '/login');
  // Every log-in route sends the member back here through resumePath.
  assert.equal((await (await go('/test-login/7')).json()).next, START);

  const page = await go(START);
  const html = await page.text();
  assert.match(html, /Log in to the iPhone app\?/);
  assert.equal(codes.length, 0, 'opening the page issues nothing until the member continues');
  assert.match(page.headers.get('content-security-policy'), /form-action com\.hellomaal\.app: 'self'/);

  const done = await go('/login/iphone', { method: 'POST', form: { member: '7' } });
  const callback = new URL(done.headers.get('location'));
  assert.equal(callback.protocol, 'com.hellomaal.app:');
  assert.equal(callback.searchParams.get('state'), STATE);
  const code = callback.searchParams.get('code');
  assert.ok(!JSON.stringify(codes).includes(code), 'only a hash of the code is stored');

  const swapped = await post('/api/app-sign-in/token', { code, code_verifier: VERIFIER, device_name: ' iPhone\n18 Pro ' });
  assert.equal(swapped.headers.get('cache-control'), 'no-store');
  const { key } = await swapped.json();
  assert.match(key, appSignIn.KEY_RE);
  assert.ok(!JSON.stringify(signIns).includes(key), 'only a hash of the key is stored');
  assert.equal(signIns[0].deviceName, 'iPhone 18 Pro');

  const before = Object.keys(store.sessions).length;
  const me = await fetch(`${base()}/api/v1/whoami`, { headers: bearer(key) });
  assert.deepEqual(await me.json(), { userId: 7 });
  assert.equal(me.headers.get('set-cookie'), null);
  assert.equal(Object.keys(store.sessions).length, before, 'a key never creates a website session');
  assert.deepEqual(events, [['sign_in', 7, 'iphone_app']]);
});

test('a code works once, only with its own verifier, and a wrong try burns it', async () => {
  const code = (await getCode()).searchParams.get('code');
  const stolen = await post('/api/app-sign-in/token', { code, code_verifier: 'x'.repeat(64) });
  assert.equal(stolen.status, 400);
  assert.equal((await post('/api/app-sign-in/token', { code, code_verifier: VERIFIER })).status, 400);
  assert.equal(signIns.length, 0);

  const second = (await getCode()).searchParams.get('code');
  assert.equal((await post('/api/app-sign-in/token', { code: second, code_verifier: VERIFIER })).status, 200);
  assert.equal((await post('/api/app-sign-in/token', { code: second, code_verifier: VERIFIER })).status, 400);
  assert.equal(signIns.length, 1);
});

test('odd input is a 400, never a 500', async () => {
  for (const body of [{}, { code: ['a'], code_verifier: {} }, { code: 'a'.repeat(43), code_verifier: 5 }, { code: 'a'.repeat(9999), code_verifier: VERIFIER }]) {
    assert.equal((await post('/api/app-sign-in/token', body)).status, 400);
  }
  for (const query of ['', '?code_challenge=short&state=short', `?code_challenge=${CHALLENGE}`, `?code_challenge[]=${CHALLENGE}&state=${STATE}`]) {
    assert.equal((await browser()(`/login/iphone${query}`)).status, 400);
  }
  assert.equal(appSignIn.deviceName({}), 'iPhone');
  assert.equal(appSignIn.deviceName('x'.repeat(5000)).length, 60);
});

test('continuing needs a fresh request from the app and our own page', async () => {
  const go = browser();
  await go('/test-login/7');
  assert.equal((await go('/login/iphone', { method: 'POST' })).status, 400, 'no request from the app');
  await go(START);
  assert.equal((await go('/login/iphone', { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal(codes.length, 0);
  const at = Date.now() - 21 * 60 * 1000;
  assert.equal(appSignIn.pendingSignIn({ session: { appSignIn: { challenge: CHALLENGE, state: STATE, at } } }), null);
});

test('use another account logs this browser out and keeps the app’s request', async () => {
  const go = browser();
  await go('/test-login/7');
  await go(START);
  assert.equal((await go('/login/iphone', { method: 'POST', form: { choice: 'switch' } })).headers.get('location'), '/login');
  assert.deepEqual(await (await go('/api/v1/whoami')).json(), { userId: null });
  assert.equal((await (await go('/test-login/8')).json()).next, START);
});

test('a key does nothing outside /api and cannot mint credentials', async () => {
  const key = await getKey();
  for (const url of ['/admin', '/billing/x']) {
    assert.deepEqual(await (await fetch(base() + url, { headers: bearer(key) })).json(), { userId: null }, url);
  }
  for (const url of ['/api/v1/collaboration/grants', '/api/v1/collaboration/households/1/ownership', '/api/v1/partners/x/consents', '/api/auth/login', '/api/AUTH/login', '/api/v1/api-tokens', '/api/v1/api-tokens/']) {
    assert.equal((await post(url, {}, bearer(key))).status, 403, url);
  }
  for (const url of ['/api//v1/api-tokens', '/api//v1/webhooks', '/api//v1/security/2fa/start', '/api//auth/login', '/api/v1//api-tokens', '/API//v1/api-tokens']) {
    const r = await post(url, {}, bearer(key));
    assert.ok(r.status >= 400, `${url} ${r.status}`);
  }
  assert.equal((await fetch(`${base()}/api/v1/api-tokens`, { headers: bearer(key) })).status, 200);
});

test('a key can do what Settings › Family does, and change no other shared access', async () => {
  const key = await getKey();
  const send = async (method, path) => (await fetch(`${base()}/api/v1/collaboration${path}`, { method, headers: bearer(key) })).status;
  for (const [method, path] of [
    ['POST', '/households'], ['POST', '/households/1/members'], ['DELETE', '/households/1/members/8'],
    ['DELETE', '/households/1/invites/3'], ['POST', '/households/1/leave'], ['PUT', '/households/1/shares/cash_accounts/4'],
    ['POST', '/household-invites/3/accept'], ['POST', '/household-invites/3/decline'],
  ]) assert.equal(await send(method, path), 200, `${method} ${path}`);
  for (const [method, path] of [
    ['PUT', '/households/1/ownership'], ['PATCH', '/households/1/members/8'], ['DELETE', '/households'], ['POST', '/householdsx'],
    ['POST', '/grants'], ['POST', '/grants/1/accept'], ['DELETE', '/grants/1'], ['POST', '/documents'], ['DELETE', '/documents/1'],
    ['POST', '/households/1/members/..%2f..%2fgrants'], ['PUT', '/households/1/shares/cash_accounts/4/x'], ['POST', '/household-invites/x/accept'],
  ]) assert.equal(await send(method, path), 403, `${method} ${path}`);
});

test('a key reaches the two-step setting, which asks for its own proof', async () => {
  const key = await getKey();
  assert.deepEqual(await (await post('/api/v1/security/2fa/start', {}, bearer(key))).json(), { userId: 7 });
});

test('a key never reaches the staff tools, even to read, but can read shared access', async () => {
  const key = await getKey();
  assert.equal((await fetch(`${base()}/api/v1/admin/partners`, { headers: bearer(key) })).status, 403);
  assert.equal((await fetch(`${base()}/api/v1/collaboration/grants`, { headers: bearer(key) })).status, 200);
});

test('continuing is for the account on the page: switching in another tab asks again', async () => {
  const go = browser();
  await go('/test-login/7');
  assert.match(await (await go(START)).text(), /name="member" value="7"/);
  await go('/test-login/8');
  await go(START);
  const r = await go('/login/iphone', { method: 'POST', form: { member: '7' } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /name="member" value="8"/);
  assert.equal(codes.length, 0);
});

test('the log-in addresses are rate limited by default', async () => {
  const limited = express();
  limited.use(express.json());
  limited.use('/api', createAppSignInApiRouter({ db }));
  const s = limited.listen(0);
  try {
    const statuses = await Promise.all(Array.from({ length: 31 }, () => fetch(`http://127.0.0.1:${s.address().port}/api/app-sign-in/token`, { method: 'POST' }).then((r) => r.status)));
    assert.equal(statuses.filter((x) => x === 429).length, 1);
  } finally { s.close(); }
});

test('an unknown key is refused even with a valid website cookie', async () => {
  const go = browser();
  await go('/test-login/7');
  for (const key of [`hmapp_${'a'.repeat(43)}`, 'hmapp_short']) {
    const r = await go('/api/v1/whoami', { headers: bearer(key) });
    assert.equal(r.status, 401);
    assert.equal((await r.json()).code, 'app_sign_in_ended');
  }
  db.broken = true;
  assert.equal((await go('/api/v1/whoami', { headers: bearer(`hmapp_${'a'.repeat(43)}`) })).status, 503);
});

test('sign out from the app, and from Settings, only ever for your own iPhone', async () => {
  const mine = await getKey(7);
  const theirs = await getKey(8);
  const list = await (await fetch(`${base()}/api/v1/app-sign-ins`, { headers: bearer(mine) })).json();
  assert.deepEqual(list.devices.map((d) => [d.name, d.current]), [['iPhone 18 Pro', true]]);
  const theirId = signIns.find((s) => s.userId === 8).id;
  const attack = await fetch(`${base()}/api/v1/app-sign-ins/${theirId}`, { method: 'DELETE', headers: bearer(mine) });
  assert.equal(attack.status, 404);
  assert.equal((await fetch(`${base()}/api/v1/whoami`, { headers: bearer(theirs) })).status, 200);

  assert.equal((await post('/api/app-sign-in/sign-out', {}, bearer(mine))).status, 200);
  assert.equal((await fetch(`${base()}/api/v1/whoami`, { headers: bearer(mine) })).status, 401);

  const go = browser();
  await go('/test-login/8');
  assert.equal((await go(`/api/v1/app-sign-ins/${theirId}`, { method: 'DELETE' })).status, 200);
  assert.equal((await fetch(`${base()}/api/v1/whoami`, { headers: bearer(theirs) })).status, 401);
  assert.equal((await go('/api/v1/app-sign-ins/x', { method: 'DELETE' })).status, 404);
});

test('a password change ends a key, and deleting the account works with one', async () => {
  const key = await getKey();
  assert.deepEqual(await (await post('/api/v1/leave', {}, bearer(key))).json(), { left: true });
  versions[7] = 1; // even if the key check itself missed it, session-credentials does not
  assert.deepEqual(await (await fetch(`${base()}/api/v1/whoami`, { headers: bearer(key) })).json(), { userId: null });
});

test('switched off: no pages, no swaps, and existing keys stop', async () => {
  const key = await getKey();
  for (const value of [undefined, '', 'off', 'true', '1']) {
    if (value === undefined) delete process.env.APP_SIGN_IN; else process.env.APP_SIGN_IN = value;
    assert.equal((await browser()(START)).status, 404);
    assert.equal((await post('/api/app-sign-in/token', { code: 'a'.repeat(43), code_verifier: VERIFIER })).status, 404);
    assert.deepEqual(await (await fetch(`${base()}/api/v1/whoami`, { headers: bearer(key) })).json(), { userId: null });
  }
  const go = browser();
  await go('/test-login/7');
  assert.deepEqual(await (await go('/api/v1/app-sign-ins')).json(), { enabled: false, devices: [] });
});

test('server.js checks keys before the cookie session, and every log-in route returns to the app', () => {
  const fs = require('node:fs');
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const server = read('server.js');
  assert.ok(server.indexOf('createAttachAppSignIn()') > 0 && server.indexOf('createAttachAppSignIn()') < server.indexOf('app.use(sessionMiddleware)'));
  assert.equal(read('routes/auth.js').match(/appSignIn\.resumePath\(req\)/g).length, 2, 'password and emailed code');
  assert.match(read('routes/oauth.js'), /resumePath\(req\)/);
});
