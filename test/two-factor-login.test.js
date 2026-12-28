'use strict';

// HEL-230: an emailed code alone must never sign in an account that has
// two-factor turned on. The password has to be checked first, in the same
// browser session, before the code can finish the sign-in.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const users = require('../db/users');
const passwordAuth = require('../services/password-auth');
const otpEmail = require('../services/auth-otp-email');
const mail = require('../services/email');

const CODE = '123456';
const twoFactorUser = { id: 21, name: 'Fixture 2FA', email: '2fa@example.invalid', email_verified: true, two_factor_enabled: true, credential_version: 3 };
const plainUser = { id: 22, name: 'Fixture plain', email: 'plain@example.invalid', email_verified: true, two_factor_enabled: false, credential_version: 4 };
const byEmail = new Map([[twoFactorUser.email, twoFactorUser], [plainUser.email, plainUser]]);

let issuedCodes, sentCodes, notices, cleared;
let issuedExpiries = [];
beforeEach(() => { issuedCodes = []; issuedExpiries = []; sentCodes = []; notices = []; cleared = []; });

users.findUserByEmail = async (email) => byEmail.get(email) || null;
users.consumeOtp = async (email, code, { passwordUserId = null, passwordCredentialVersion = null } = {}) => {
  const user = code === CODE ? byEmail.get(email) || null : null;
  if (!user) return null;
  cleared.push(user.id);
  // Mirrors the SQL: the password step must name this user at the current version.
  if (user.two_factor_enabled && (passwordUserId !== user.id || passwordCredentialVersion !== user.credential_version)) return { twoFactorBlocked: true };
  return { user };
};
users.setOtp = async (userId, _code, expiresAt) => { issuedCodes.push(userId); issuedExpiries.push(expiresAt.getTime()); };
users.clearOtp = async (userId) => { cleared.push(userId); };
users.getOtpLockStatus = async () => null;
users.incrementOtpAttempts = async () => null;
require('../db/otp-lockout').reserveOtpAttempt = async () => ({ allowed: true });
require('../db/otp-lockout').clearOtpFailures = async () => {};
users.resetOtpAttempts = async () => {};
users.markEmailVerified = async () => {};
users.recordLogin = async () => {};
users.resetFailedAttempts = async () => {};
passwordAuth.verifyPasswordLogin = async (email, password) => (password === 'right-password' ? byEmail.get(email) || null : null);
otpEmail.sendOtpEmail = async (email) => { sentCodes.push(email); };
mail.sendEmail = async (message) => { notices.push(message); };

const auth = require('../routes/auth');
const api = require('../routes/api');

function post(router, path) {
  return router.stack.find(({ route }) => route?.path === path && route.methods.post).route.stack.at(-1).handle;
}

function newSession() {
  return {
    save(cb) { if (cb) cb(); },
    regenerate(cb) { for (const k of Object.keys(this)) if (typeof this[k] !== 'function') delete this[k]; cb(); },
  };
}

async function call(handler, session, body) {
  const result = { status: 200 };
  const req = { query: {}, body, session, headers: {}, socket: { remoteAddress: '127.0.0.1' }, ip: '127.0.0.1' };
  await new Promise((resolve) => {
    const res = {
      status(code) { result.status = code; return this; },
      json(b) { result.body = b; resolve(); },
      render(view, locals) { result.view = view; result.locals = locals; resolve(); },
      redirect(location) { result.location = location; resolve(); },
    };
    Promise.resolve(handler(req, res)).then(() => setImmediate(resolve));
  });
  return result;
}

const requestCode = (session, email) => call(post(auth, '/login/email-code'), session, { email });
const enterCode = (session, email) => call(post(auth, '/verify-email'), session, { email, code: CODE });

test('a passwordless code request for a 2FA account issues no code', async () => {
  const session = newSession();
  const known = await requestCode(session, twoFactorUser.email);
  const unknown = await requestCode(newSession(), 'nobody@example.invalid');
  assert.deepEqual(issuedCodes, []);
  assert.deepEqual(sentCodes, []);
  // Same response as an unknown address, so the page reveals nothing.
  assert.equal(known.location, '/verify-email');
  assert.equal(unknown.location, known.location);
  // The owner gets a short notice telling them to use their password instead.
  assert.equal(notices.length, 1);
  assert.equal(notices[0].to, twoFactorUser.email);
});

test('a valid emailed code alone does not sign in a 2FA account', async () => {
  const session = newSession();
  await requestCode(session, twoFactorUser.email);
  const result = await enterCode(session, twoFactorUser.email);
  assert.equal(session.userId, undefined);
  assert.equal(result.view, 'auth-verify-otp');
  assert.match(result.locals.error, /password or Google/);
  // The code is burnt so it can't be replayed.
  assert.deepEqual(cleared, [twoFactorUser.id]);
});

test('a code from another browser session does not count as the password step', async () => {
  const withPassword = newSession();
  await call(post(auth, '/login'), withPassword, { email: twoFactorUser.email, password: 'right-password' });
  const attacker = newSession();
  await enterCode(attacker, twoFactorUser.email);
  assert.equal(attacker.userId, undefined);
});

test('password then emailed code signs in a 2FA account (form login)', async () => {
  const session = newSession();
  const step1 = await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  assert.equal(step1.location, '/verify-email');
  assert.deepEqual(issuedCodes, [twoFactorUser.id]);
  const step2 = await enterCode(session, twoFactorUser.email);
  assert.equal(session.userId, twoFactorUser.id);
  assert.equal(step2.location, '/app');
});

test('password then emailed code signs in a 2FA account (JSON login)', async () => {
  const session = newSession();
  const step1 = await call(post(api, '/auth/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  assert.equal(step1.body.requires2fa, true);
  await enterCode(session, twoFactorUser.email);
  assert.equal(session.userId, twoFactorUser.id);
});

test('resending a code for a 2FA account needs the password step first', async () => {
  const resend = post(auth, '/resend-otp');
  const passwordless = newSession();
  await requestCode(passwordless, twoFactorUser.email);
  await call(resend, passwordless, { email: twoFactorUser.email });
  assert.deepEqual(issuedCodes, []);

  const withPassword = newSession();
  await call(post(auth, '/login'), withPassword, { email: twoFactorUser.email, password: 'right-password' });
  await call(resend, withPassword, { email: twoFactorUser.email });
  assert.deepEqual(issuedCodes, [twoFactorUser.id, twoFactorUser.id]);
});

test('passwordless sign-in still works for accounts without 2FA', async () => {
  const session = newSession();
  await requestCode(session, plainUser.email);
  assert.deepEqual(issuedCodes, [plainUser.id]);
  const result = await enterCode(session, plainUser.email);
  assert.equal(session.userId, plainUser.id);
  assert.equal(result.location, '/app');
});

test('form and JSON password sign-in save the verified credential version', async () => {
  for (const handler of [post(auth, '/login'), post(api, '/auth/login')]) {
    const session = newSession();
    await call(handler, session, { email: plainUser.email, password: 'right-password' });
    assert.equal(session.userId, plainUser.id);
    assert.equal(session.credentialVersion, plainUser.credential_version);
  }
});

test('two-factor confirmation requires a password step at the current version', async () => {
  // A real, fresh password step; only the recorded credential version is stale.
  const session = newSession();
  await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  assert.equal(session.twoFactorPasswordUserId, twoFactorUser.id);
  assert.equal(session.twoFactorCredentialVersion, twoFactorUser.credential_version);
  session.twoFactorCredentialVersion = twoFactorUser.credential_version - 1;
  await enterCode(session, twoFactorUser.email);
  assert.equal(session.userId, undefined, 'a password step from an older credential version does not finish sign-in');
});

test('a resent 2FA code expires with the password step, not ten minutes later', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const session = newSession();
  await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  const approvedAt = now;
  now += 9 * 60 * 1000;
  await call(post(auth, '/resend-otp'), session, { email: twoFactorUser.email });
  assert.deepEqual(issuedCodes, [twoFactorUser.id, twoFactorUser.id]);
  assert.equal(issuedExpiries[1], approvedAt + 10 * 60 * 1000, 'the resent code ends when the password step does');
});

test('the password step expires with the code it unlocks', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const session = newSession();
  await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  now += 10 * 60 * 1000 + 1;
  const resent = await call(post(auth, '/resend-otp'), session, { email: twoFactorUser.email });
  assert.deepEqual(issuedCodes, [twoFactorUser.id], 'only the original code; no resend after expiry');
  assert.equal(resent.status, 409, 'the expired password step is reported, not a sent code');
  assert.equal(resent.body.code, 'password_step_expired');
  assert.equal(resent.body.ok, false);
  await enterCode(session, twoFactorUser.email);
  assert.equal(session.userId, undefined);
});

test('signing out everywhere also removes browsers part-way through two-factor sign-in', async (t) => {
  const pool = require('../db/pool');
  const calls = [];
  t.mock.method(pool, 'query', async (sql, params) => { calls.push({ sql, params }); return { rowCount: 2 }; });
  assert.equal(await require('../db/sessions').destroyUserSessions(21, 'keep'), 2);
  assert.match(calls[0].sql, /DELETE FROM session/);
  assert.match(calls[0].sql, /sess->>'twoFactorPasswordUserId' = \$1::text/);
  assert.deepEqual(calls[0].params, ['21', 'keep']);
});
