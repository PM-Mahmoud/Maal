'use strict';
// Google log-in and two-step verification, linking Google to an account, and
// finishing an abandoned sign-up with an emailed code. No network or database.

const assert = require('node:assert/strict');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { test, beforeEach } = require('node:test');
const users = require('../db/users');
const passwordAuth = require('../services/password-auth');
const otpEmail = require('../services/auth-otp-email');
const mail = require('../services/email');

const CODE = '123456';
const twoStep = { id: 31, name: 'Fixture', email: 'two@example.invalid', provider: 'google', email_verified: true, two_factor_enabled: true, credential_version: 3 };
const plain = { id: 32, name: 'Fixture', email: 'plain@example.invalid', provider: 'google', email_verified: true, two_factor_enabled: false, credential_version: 1 };
const unlinked = { id: 33, name: 'Fixture', email: 'unlinked@example.invalid', provider: 'credentials', email_verified: true, two_factor_enabled: true, credential_version: 5 };
const noPassword = { id: 34, name: 'Fixture', email: 'codes@example.invalid', provider: 'credentials', email_verified: true, two_factor_enabled: false, credential_version: 0 };
const unverified = { id: 35, name: 'Fixture', email: 'half@example.invalid', provider: 'credentials', email_verified: false, two_factor_enabled: false, credential_version: 0 };
const byEmail = new Map([twoStep, plain, unlinked, noPassword, unverified].map((u) => [u.email, u]));
const byGoogle = new Map([['g-two', twoStep], ['g-plain', plain]]);

let codes, linked;
beforeEach(() => { codes = []; linked = []; });

users.findUserByEmail = async (email) => byEmail.get(email) || null;
users.findUserByProvider = async (_provider, id) => byGoogle.get(id) || null;
users.setOtp = async (id, _code, _expires, options) => { codes.push({ id, ...options }); };
users.consumeOtp = async (email, code, { passwordUserId, passwordCredentialVersion }) => {
  const user = code === CODE ? byEmail.get(email) : null;
  if (!user) return null;
  if (user.two_factor_enabled && (passwordUserId !== user.id || passwordCredentialVersion !== user.credential_version)) return { twoFactorBlocked: true };
  return { user };
};
users.linkGoogle = async (...args) => { linked.push(args); return true; };
users.getOtpLockStatus = async () => null;
users.recordLogin = async () => {};
users.resetFailedAttempts = async () => {};
require('../db/otp-lockout').reserveOtpAttempt = async () => ({ allowed: true });
require('../db/otp-lockout').clearOtpFailures = async () => {};
passwordAuth.verifyPasswordLogin = async (email, password) => (password === 'right-password' ? byEmail.get(email) || null : null);
otpEmail.sendOtpEmail = async () => {};
mail.sendEmail = async () => {};

const auth = require('../routes/auth');
const oauth = require('../routes/oauth');
const handler = (router, method, path) => router.stack.find(({ route }) => route?.path === path && route.methods[method]).route.stack.at(-1).handle;

function newSession(over = {}) {
  return {
    save(cb) { if (cb) cb(); },
    regenerate(cb) { for (const k of Object.keys(this)) if (typeof this[k] !== 'function') delete this[k]; cb(); },
    ...over,
  };
}

async function call(fn, session, { body = {}, query = {} } = {}) {
  const out = {};
  const req = { query, body, session, headers: {}, get: () => 'app.example.invalid', protocol: 'https', socket: { remoteAddress: '127.0.0.1' }, ip: '127.0.0.1' };
  await new Promise((resolve) => {
    const res = {
      status(c) { out.status = c; return this; },
      json(b) { out.body = b; resolve(); },
      render(view, locals) { Object.assign(out, { view, locals }); resolve(); },
      redirect(location) { out.location = location; resolve(); },
    };
    Promise.resolve(fn(req, res)).then(() => setImmediate(resolve));
  });
  return out;
}

/** Answers Google's token and profile calls. */
function mockGoogle(t, sub, email) {
  t.mock.method(https, 'request', (options, onResponse) => {
    const request = new EventEmitter();
    request.write = () => {};
    request.end = () => {
      const response = new EventEmitter();
      onResponse(response);
      response.emit('data', JSON.stringify(options.hostname === 'www.googleapis.com' ? { sub, email, name: 'Fixture' } : { access_token: 'token' }));
      response.emit('end');
    };
    return request;
  });
}
const google = (session) => call(handler(oauth, 'get', '/auth/google/callback'), Object.assign(session, { oauthState: 's', oauthBase: 'https://app.example.invalid' }), { query: { code: 'c', state: 's' } });
const enterCode = (session, email) => call(handler(auth, 'post', '/verify-email'), session, { body: { email, code: CODE } });

test('Google log-in on a two-step account asks for the emailed code', async (t) => {
  mockGoogle(t, 'g-two', twoStep.email);
  const session = newSession({ oauthNext: '/app/goals' });
  const first = await google(session);
  assert.equal(first.location, '/verify-email');
  assert.equal(session.userId, undefined, 'not logged in yet');
  assert.deepEqual(codes.map((c) => c.id), [twoStep.id]);
  const second = await enterCode(session, twoStep.email);
  assert.equal(session.userId, twoStep.id);
  assert.equal(session.provider, 'google');
  assert.equal(second.location, '/app/goals');
});

test('Google log-in without two-step goes straight back to the page it came from', async (t) => {
  mockGoogle(t, 'g-plain', plain.email);
  const session = newSession({ oauthNext: '/app/goals' });
  assert.equal((await google(session)).location, '/app/goals');
  assert.equal(session.userId, plain.id);
  assert.deepEqual(codes, []);
});

test('the page to return to must be on this site', async () => {
  const start = handler(oauth, 'get', '/auth/google');
  process.env.GOOGLE_CLIENT_ID = 'fixture';
  try {
    for (const [next, kept] of [['/app/goals', '/app/goals'], ['https://evil.example', null], ['//evil.example', null], [undefined, null]]) {
      const session = newSession();
      await call(start, session, { query: { next } });
      assert.equal(session.oauthNext, kept);
    }
  } finally { delete process.env.GOOGLE_CLIENT_ID; }
});

test('a signed-out visitor is sent to log in and back to the page they asked for', () => {
  const { loginPath } = require('../lib/auth-tokens');
  assert.equal(loginPath('/app/goals?tab=2'), '/login?next=%2Fapp%2Fgoals%3Ftab%3D2');
  assert.equal(loginPath('/app'), '/login');
  assert.equal(loginPath('//evil.example'), '/login');
});

const pendingGoogleLink = { googleId: 'g-new', email: unlinked.email, name: 'Fixture' };

test('a waiting Google link is finished after the code, not before', async () => {
  const session = newSession({ pendingGoogleLink });
  await call(handler(auth, 'post', '/login'), session, { body: { email: unlinked.email, password: 'right-password' } });
  assert.deepEqual(linked, []);
  await enterCode(session, unlinked.email);
  assert.deepEqual(linked, [[unlinked.id, 'g-new', unlinked.credential_version]]);
  assert.equal(session.userId, unlinked.id);
});

test('after linking, the member lands on the page they first asked for', async (t) => {
  mockGoogle(t, 'g-new', noPassword.email);
  const session = newSession({ oauthNext: '/app/goals' });
  assert.equal((await google(session)).location, '/auth/google/link-required');
  const done = await call(handler(auth, 'post', '/login'), session, { body: { from: 'google-link', password: 'right-password' } });
  assert.equal(done.location, '/app/goals');
  assert.deepEqual(linked, [[noPassword.id, 'g-new', 0]]);
});

test('a waiting link for another address is never attached', async () => {
  const session = newSession({ pendingGoogleLink: { ...pendingGoogleLink, email: 'someone-else@example.invalid' } });
  await call(handler(auth, 'post', '/login'), session, { body: { email: unlinked.email, password: 'right-password' } });
  await enterCode(session, unlinked.email);
  assert.equal(session.userId, unlinked.id);
  assert.deepEqual(linked, []);
});

test('a member with no password links Google with an emailed code to the address Google gave', async () => {
  const session = newSession({ pendingGoogleLink: { ...pendingGoogleLink, email: noPassword.email } });
  await call(handler(auth, 'post', '/login/email-code'), session, { body: { email: 'attacker@example.invalid', from: 'google-link' } });
  assert.equal(session.pendingEmail, noPassword.email);
  await enterCode(session, noPassword.email);
  assert.deepEqual(linked, [[noPassword.id, 'g-new', 0]]);
});

test('an ordinary emailed-code log-in does not link a Google account left waiting', async () => {
  const session = newSession({ pendingGoogleLink: { ...pendingGoogleLink, email: noPassword.email } });
  await call(handler(auth, 'post', '/login/email-code'), session, { body: { email: noPassword.email } });
  await enterCode(session, noPassword.email);
  assert.equal(session.userId, noPassword.id);
  assert.deepEqual(linked, []);
});

test('finishing a sign-up with a log-in code goes to the welcome steps', async () => {
  const session = newSession();
  await call(handler(auth, 'post', '/login/email-code'), session, { body: { email: unverified.email } });
  assert.equal(codes[0].keepPending, false, 'another browser never keeps the password chosen at sign-up');
  assert.equal((await enterCode(session, unverified.email)).location, '/welcome');
});

test('in the browser that signed up, the chosen password is kept', async () => {
  const session = newSession({ signupBinding: { email: unverified.email, value: 'fixture-binding' } });
  await call(handler(auth, 'post', '/login/email-code'), session, { body: { email: unverified.email } });
  assert.equal(codes[0].keepPending, true);
  await call(handler(auth, 'post', '/resend-otp'), session, { body: { email: unverified.email } });
  assert.equal(codes[1].keepPending, true, 'and still is when the code is sent again');
});

test('Google comes back to the hostname the visitor used, not the host platform’s own', async () => {
  const { createOriginLock } = require('../lib/origin-lock');
  const headers = { host: 'maal-x1.ondigitalocean.app', 'x-maal-origin-secret': 'fixture', 'x-maal-host': 'app.example.invalid' };
  const req = { path: '/auth/google', method: 'GET', query: {}, session: newSession(), protocol: 'https', get: (n) => headers[n.toLowerCase()] };
  createOriginLock('fixture')(req, {}, () => {});
  process.env.GOOGLE_CLIENT_ID = 'fixture';
  try {
    const location = await new Promise((resolve) => { handler(oauth, 'get', '/auth/google')(req, { redirect: resolve }); });
    assert.equal(new URL(location).searchParams.get('redirect_uri'), 'https://app.example.invalid/auth/google/callback');
  } finally { delete process.env.GOOGLE_CLIENT_ID; }
});
