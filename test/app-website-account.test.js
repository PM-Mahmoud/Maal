'use strict';
// Pages the iPhone app opens in the browser (lib/account-switch.js): they must
// never carry on as whoever the browser happens to be logged in as.
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { test, after } = require('node:test');
const express = require('express');
const session = require('express-session');

global.__maalPool = { query: async () => ({ rows: [{ credential_version: 0 }] }), on() {} };
const { loginPath, safeRedirectPath } = require('../lib/auth-tokens');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.use(express.urlencoded({ extended: true }));
app.use(require('../lib/host-split').createHostSplit({ APP_HOST: 'app.example.test' }, { sections: new Set(['accounts', 'settings']) }));
app.use(session({ secret: 'test-only', resave: false, saveUninitialized: false }));
app.use(require('../lib/account-switch'));
app.get('/test-login/:id', (req, res) => {
  const next = safeRedirectPath(req.query.next, '/app');
  req.session.regenerate(() => {
    Object.assign(req.session, { userId: Number(req.params.id), name: `Member ${req.params.id}`, email: `m${req.params.id}@example.invalid` });
    req.session.save(() => res.redirect(next));
  });
});
app.use(require('../routes/auth'));
app.use(require('../routes/oauth'));
app.get(/^\/app(\/.*)?$/, (req, res) => (req.session.userId ? res.send(`page of ${req.session.userId}`) : res.redirect(loginPath(req.url))));

const server = app.listen(0);
after(() => server.close());

function browser(host = 'app.example.test') {
  let cookie = '';
  const go = (url, form) => new Promise((resolve, reject) => {
    const body = form && new URLSearchParams(form).toString();
    const headers = { host, ...(cookie ? { cookie } : {}), ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length } : {}) };
    const req = http.request({ port: server.address().port, path: url, method: form ? 'POST' : 'GET', headers }, (res) => {
      const set = (res.headers['set-cookie'] || [])[0];
      if (set) cookie = set.split(';')[0];
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location, text, cache: res.headers['cache-control'], url }));
    });
    req.on('error', reject);
    req.end(body);
  });
  /** Follows redirects, as a browser does. */
  const open = async (url, form) => {
    let r = await go(url, form);
    for (let i = 0; r.to; i++) { assert.ok(i < 6, 'a redirect loop'); r = await go(r.to); }
    return r;
  };
  return { go, open };
}

const PAGE = '/app/accounts?hm_member=7';
const NEXT = `/login?next=${encodeURIComponent(PAGE)}`;

test('another account in the browser: asks for the app’s account and shows no page of either', async () => {
  const b = browser();
  await b.open('/test-login/8');
  const r = await b.open(PAGE);
  assert.equal(r.url, NEXT);
  assert.match(r.text, /Log in with your app’s account/);
  assert.match(r.text, /m8@example\.invalid/, 'says who is logged in here');
  assert.doesNotMatch(r.text, /Continue as|m7@/, 'no way to carry on by mistake, and nothing about the app’s account');
});

test('logging in as the app’s account then opens the page, without the member in the address', async () => {
  const b = browser();
  await b.open('/test-login/8');
  await b.open(PAGE);
  const form = await b.open('/logout', { then: 'login', next: PAGE });
  assert.equal(form.url, NEXT);
  assert.match(form.text, /Log in with the same account as your HelloMaal app/);
  const page = await b.open(`/test-login/7?next=${encodeURIComponent(PAGE)}`);
  assert.deepEqual([page.text, page.url], ['page of 7', '/accounts']);
});

test('logging in as the wrong account again asks again', async () => {
  const b = browser();
  const r = await b.open(`/test-login/8?next=${encodeURIComponent(PAGE)}`);
  assert.match(r.text, /Log in with your app’s account/);
});

test('the same account, on either address and with other parameters kept', async () => {
  for (const [host, url, end] of [
    ['app.example.test', PAGE, '/accounts'],
    ['app.example.test', '/settings/security?hm_member=7&tab=a', '/settings/security?tab=a'],
    ['localhost', PAGE, '/app/accounts'],
  ]) {
    const b = browser(host);
    await b.open('/test-login/7');
    const r = await b.open(url);
    assert.deepEqual([r.text, r.url], ['page of 7', end]);
  }
});

test('nobody logged in: the ordinary log-in form, which knows where to go back to', async () => {
  const r = await browser().open(PAGE);
  assert.equal(r.url, NEXT);
  assert.match(r.text, /Log in with the same account as your HelloMaal app/);
});

test('a cancelled Google log-in still knows which account was asked for', async () => {
  process.env.GOOGLE_CLIENT_ID = 'test-only';
  const b = browser();
  await b.go(`/auth/google?next=${encodeURIComponent(PAGE)}`);
  assert.equal((await b.go('/auth/google/callback?error=access_denied')).to, `${NEXT}&error=google_denied`);
  assert.equal((await browser().go('/auth/google/callback?error=access_denied')).to, '/login?error=google_denied');
});

test('taking the member out of an address never leaves the site', async () => {
  const b = browser('localhost');
  await b.open('/test-login/7');
  assert.equal((await b.go('/app/..//evil.example?hm_member=7')).to, '/app');
});

test('an address with no member works as before',async () => {
  const b = browser();
  await b.open('/test-login/8');
  assert.equal((await b.open('/app/accounts')).text, 'page of 8');
  assert.match((await b.open('/login')).text, /Continue as Member/);
});

test('logging out never leaves the site', async () => {
  const b = browser();
  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example']) {
    assert.equal((await b.go('/logout', { then: 'login', next })).to, '/login');
  }
});
