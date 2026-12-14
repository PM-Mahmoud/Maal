'use strict';

// HEL-230: an emailed code alone must never sign in an account that has
// two-factor turned on. The password has to be checked first, in the same
// browser session, before the code can finish the sign-in.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const { OTP_TTL } = require('../lib/two-factor-approval');
const users = require('../db/users');
const passwordAuth = require('../services/password-auth');
const otpEmail = require('../services/auth-otp-email');
const mail = require('../services/email');

const CODE = '123456';
const twoFactorUser = { id: 21, name: 'Fixture 2FA', email: '2fa@example.invalid', email_verified: true, two_factor_enabled: true, password_hash: 'original-password-hash' };
const plainUser = { id: 22, name: 'Fixture plain', email: 'plain@example.invalid', email_verified: true, two_factor_enabled: false };
const byEmail = new Map([[twoFactorUser.email, twoFactorUser], [plainUser.email, plainUser]]);

let issuedCodes, sentCodes, notices, cleared;
beforeEach(() => {
  issuedCodes = []; sentCodes = []; notices = []; cleared = [];
  byEmail.set(twoFactorUser.email, twoFactorUser);
});

users.findUserByEmail = async (email) => byEmail.get(email) || null;
users.findUserByOtp = async (email, code) => (code === CODE ? byEmail.get(email) || null : null);
users.setOtp = async (userId) => { issuedCodes.push(userId); };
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
    destroy(cb) { this.regenerate(cb); },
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
  assert.match(result.locals.error, /password/i);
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

for (const [kind, login] of [['form', post(auth, '/login')], ['JSON', post(api, '/auth/login')]]) {
  test(`a password change invalidates pending ${kind} approval even if its session survives`, async () => {
    const session = newSession();
    await call(login, session, { email: twoFactorUser.email, password: 'right-password' });
    byEmail.set(twoFactorUser.email, { ...twoFactorUser, password_hash: 'replacement-password-hash' });

    const resend = await call(post(auth, '/resend-otp'), session, { email: twoFactorUser.email });
    assert.equal(resend.body.ok, true);
    assert.deepEqual(issuedCodes, [twoFactorUser.id]);
    const verification = await enterCode(session, twoFactorUser.email);
    assert.match(verification.locals.error, /password/i);
    assert.equal(session.userId, undefined);
  });
}

test('resending a code does not extend the password approval deadline', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const session = newSession();
  await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  now += OTP_TTL - 1;
  await call(post(auth, '/resend-otp'), session, { email: twoFactorUser.email });
  now += 1;
  await call(post(auth, '/resend-otp'), session, { email: twoFactorUser.email });
  assert.deepEqual(issuedCodes, [twoFactorUser.id, twoFactorUser.id]);
  const verification = await enterCode(session, twoFactorUser.email);
  assert.match(verification.locals.error, /password/i);
  assert.equal(session.userId, undefined);
});

test('a reset during the session write prevents the new session from being issued', async () => {
  const session = newSession();
  await call(post(auth, '/login'), session, { email: twoFactorUser.email, password: 'right-password' });
  session.save = (cb) => {
    byEmail.set(twoFactorUser.email, { ...twoFactorUser, password_hash: 'replacement-password-hash' });
    cb();
  };
  const verification = await enterCode(session, twoFactorUser.email);
  assert.equal(verification.location, '/login');
  assert.equal(session.userId, undefined);
});

test('passwordless sign-in still works for accounts without 2FA', async () => {
  const session = newSession();
  await requestCode(session, plainUser.email);
  assert.deepEqual(issuedCodes, [plainUser.id]);
  const result = await enterCode(session, plainUser.email);
  assert.equal(session.userId, plainUser.id);
  assert.equal(result.location, '/app');
});
