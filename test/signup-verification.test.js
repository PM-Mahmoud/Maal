'use strict';

// Signup is email-code only. Text-message codes (and the phone captured at
// signup) were removed with the SMS provider, so signup must never keep or
// save a phone number, and the SMS resend route must not exist.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const users = require('../db/users');
const waitlist = require('../services/waitlist-access');
const referrals = require('../services/referrals');
const referralDb = require('../db/referrals');
const otpEmail = require('../services/auth-otp-email');

const EMAIL = 'new@example.invalid';
let account, emailsSent, liveCode;

beforeEach(() => {
  account = null;
  emailsSent = [];
  liveCode = null;
});

users.findUserByEmail = async (email) => (account && email === account.email ? account : null);
users.createUser = async ({ email, name }) => (account = { id: 31, email, name, email_verified: false, two_factor_enabled: false });
users.setOtp = async (userId, code) => { liveCode = code; };
users.findUserByOtp = async (email, code) => (code === liveCode && account && email === account.email ? account : null);
users.clearOtp = async () => {};
users.getOtpLockStatus = async () => null;
users.incrementOtpAttempts = async () => null;
require('../db/otp-lockout').reserveOtpAttempt = async () => ({ allowed: true });
require('../db/otp-lockout').clearOtpFailures = async () => {};
users.resetOtpAttempts = async () => {};
users.markEmailVerified = async () => {};
users.recordLogin = async () => {};
waitlist.signupAccess = async () => ({ referral: null });
waitlist.recordJoined = async () => {};
referrals.onSignup = async () => {};
otpEmail.sendOtpEmail = async (email) => { emailsSent.push(email); };

const { requestSignup } = require('../services/signup-verification');
const auth = require('../routes/auth');

const route = (path, method) => auth.stack.find(({ route: r }) => r?.path === path && r.methods[method]);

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

test('signup denied at referral admission does not create an account or send a code', async (t) => {
  t.mock.method(waitlist, 'signupAccess', async () => ({ referral: { code: 'AAAAAAAA' } }));
  t.mock.method(referralDb, 'createReferredUser', async () => null);
  const session = newSession();
  session.referralCode = 'AAAAAAAA';
  assert.equal(await requestSignup({ session }, { email: EMAIL, name: 'Fixture' }), false);
  assert.equal(account, null);
  assert.deepEqual(emailsSent, []);
  assert.equal(session.pendingEmail, undefined);
});

test('the SMS resend and phone-change routes no longer exist', () => {
  assert.equal(route('/resend-otp-sms', 'post'), undefined);
  assert.equal(route('/api/account/phone/send-code', 'post'), undefined);
  assert.equal(route('/api/account/phone/verify', 'post'), undefined);
  assert.ok(route('/resend-otp', 'post'), 'email resend stays');
});
