'use strict';

// Signup is email-code only. Text-message codes (and the phone captured at
// signup) were removed with the SMS provider, so signup must never keep or
// save a phone number, and the SMS resend route must not exist.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const bcrypt = require('bcryptjs');
const users = require('../db/users');
const { hashOtp } = require('../lib/otp-hash');
const waitlist = require('../services/waitlist-access');
const referrals = require('../services/referrals');
const otpEmail = require('../services/auth-otp-email');

const EMAIL = 'new@example.invalid';
let account, emailsSent, liveCode, liveCodeHash;

beforeEach(() => {
  account = null;
  emailsSent = [];
  liveCode = null;
  liveCodeHash = null;
});

users.findUserByEmail = async (email) => (account && email === account.email ? account : null);
users.createUser = async ({ email, name, passwordHash }) => (account = {
  id: 31, email, name, password_hash: passwordHash ?? null, email_verified: false, two_factor_enabled: false,
});
users.setOtp = async (userId, code, expiresAt, scope) => {
  liveCode = code;
  liveCodeHash = hashOtp(code, scope);
};
users.findUserByOtp = async (email, code, scope) => (
  hashOtp(code, scope) === liveCodeHash && account && email === account.email ? account : null
);
users.clearOtp = async () => {};
users.getOtpLockStatus = async () => null;
users.incrementOtpAttempts = async () => null;
require('../db/otp-lockout').reserveOtpAttempt = async () => ({ allowed: true });
require('../db/otp-lockout').clearOtpFailures = async () => {};
users.resetOtpAttempts = async () => {};
users.activateEmailSignup = async (userId, code, scope) => {
  if (userId !== account.id || account.email_verified || hashOtp(code, scope) !== liveCodeHash) return false;
  liveCodeHash = null;
  account.password_hash = scope;
  account.email_verified = true;
  return true;
};
users.recordLogin = async () => {};
waitlist.canSignUp = async () => true;
waitlist.recordJoined = async () => {};
referrals.onSignup = async () => {};
otpEmail.sendOtpEmail = async (email) => { emailsSent.push(email); };

const { requestSignup } = require('../services/signup-verification');
const auth = require('../routes/auth');

const route = (path, method) => auth.stack.find(({ route: r }) => r?.path === path && r.methods[method]);
const post = (path) => route(path, 'post').route.stack.at(-1).handle;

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

test('signup emails a code and keeps no phone or SMS proof in the session', async () => {
  const session = newSession();
  assert.equal(await requestSignup({ session }, { email: EMAIL, name: 'Fixture', password: null, phone: '+61400000000' }), true);
  assert.deepEqual(emailsSent, [EMAIL]);
  assert.equal(session.pendingEmail, EMAIL);
  assert.equal(session.otpPurpose, 'signup');
  assert.equal(session.pendingPhone, undefined);
  assert.equal(session.smsOtpProof, undefined);
});

test('verifying with the emailed code completes signup', async () => {
  const session = newSession();
  await requestSignup({ session }, { email: EMAIL, name: 'Fixture', password: null });
  const result = await call(route('/verify-email', 'post').route.stack.at(-1).handle, session, { email: EMAIL, code: liveCode });
  assert.equal(result.location, '/welcome');
  assert.equal(session.userId, 31);
});

test('only the signup session with the matching challenge can install its password', async () => {
  const firstSession = newSession();
  const ownerSession = newSession();
  await requestSignup({ session: firstSession }, { email: EMAIL, password: 'FirstPassword123?' });
  assert.equal(account.password_hash, null, 'the account does not store a provisional password');
  const ownerPassword = 'OwnerPassword456?';
  await requestSignup({ session: ownerSession }, { email: EMAIL, password: ownerPassword });
  const rejected = await call(post('/verify-email'), firstSession, { email: EMAIL, code: liveCode });
  assert.equal(rejected.view, 'auth-verify-otp');
  assert.equal(firstSession.userId, undefined);
  assert.equal(account.email_verified, false);
  await call(post('/resend-otp'), ownerSession, { email: EMAIL });
  const accepted = await call(post('/verify-email'), ownerSession, { email: EMAIL, code: liveCode });
  assert.equal(accepted.location, '/welcome');
  assert.equal(ownerSession.signupPassword, undefined);
  assert.ok(await bcrypt.compare(ownerPassword, account.password_hash));
  assert.equal(await bcrypt.compare('FirstPassword123?', account.password_hash), false);
});

for (const flow of ['signup', 'login']) {
  test(`passwordless ${flow} discards a legacy password on first verification`, async () => {
    const ownerSession = newSession();
    account = await users.createUser({ email: EMAIL, name: 'Fixture', passwordHash: 'legacy-hash' });
    if (flow === 'signup') {
      await requestSignup({ session: ownerSession }, { email: EMAIL });
    } else {
      await call(post('/login/email-code'), ownerSession, { email: EMAIL });
    }
    await call(post('/verify-email'), ownerSession, { email: EMAIL, code: liveCode });
    assert.equal(ownerSession.userId, 31);
    assert.equal(account.email_verified, true);
    assert.equal(account.password_hash, null);
  });
}

test('an unscoped login code cannot install the password from a pending signup', async () => {
  const signupSession = newSession();
  await requestSignup({ session: signupSession }, { email: EMAIL, password: 'FirstPassword123?' });
  await call(post('/login/email-code'), newSession(), { email: EMAIL });
  await call(post('/verify-email'), signupSession, { email: EMAIL, code: liveCode });
  assert.equal(signupSession.userId, 31);
  assert.equal(account.password_hash, null);
});

test('the SMS resend and phone-change routes no longer exist', () => {
  assert.equal(route('/resend-otp-sms', 'post'), undefined);
  assert.equal(route('/api/account/phone/send-code', 'post'), undefined);
  assert.equal(route('/api/account/phone/verify', 'post'), undefined);
  assert.ok(route('/resend-otp', 'post'), 'email resend stays');
});
