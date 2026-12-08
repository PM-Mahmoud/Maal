'use strict';

// Aikido "Improper Authentication": signup used to save the phone number it
// was given straight onto the account, before anyone proved they held it.
// That let an unverified signup claim someone else's number (and the inbound
// SMS advisor matches senders by that number). The number is now saved only
// after a code texted to it is entered.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const users = require('../db/users');
const waitlist = require('../services/waitlist-access');
const referrals = require('../services/referrals');
const otpEmail = require('../services/auth-otp-email');
const sms = require('../services/sms');

const PHONE = '+61400000000';
const EMAIL = 'new@example.invalid';
let account, phonesSaved, textsSent, liveCode;

beforeEach(() => {
  account = null;
  phonesSaved = [];
  textsSent = [];
  liveCode = null;
});

users.findUserByEmail = async (email) => (account && email === account.email ? account : null);
users.createUser = async ({ email, name }) => (account = { id: 31, email, name, email_verified: false, two_factor_enabled: false });
users.setOtp = async (userId, code) => { liveCode = code; };
users.setPhone = async (userId, phone) => { phonesSaved.push([userId, phone]); };
users.findUserByOtp = async (email, code) => (code === liveCode && account && email === account.email ? account : null);
users.clearOtp = async () => {};
users.getOtpLockStatus = async () => null;
users.incrementOtpAttempts = async () => null;
users.resetOtpAttempts = async () => {};
users.markEmailVerified = async () => {};
users.recordLogin = async () => {};
waitlist.canSignUp = async () => true;
waitlist.recordJoined = async () => {};
referrals.onSignup = async () => {};
otpEmail.sendOtpEmail = async () => {};
sms.sendOtpSms = async (phone) => { textsSent.push(phone); };

const { requestSignup } = require('../services/signup-verification');
const auth = require('../routes/auth');

function post(path) {
  return auth.stack.find(({ route }) => route?.path === path && route.methods.post).route.stack.at(-1).handle;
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

async function signUp(session) {
  await requestSignup({ session }, { email: EMAIL, name: 'Fixture', password: null, phone: PHONE });
}

test('signup keeps the phone in the session and does not save it to the account', async () => {
  const session = newSession();
  await signUp(session);
  assert.deepEqual(phonesSaved, []);
  assert.equal(session.pendingPhone, PHONE);
});

test('verifying with the emailed code does not save the phone', async () => {
  const session = newSession();
  await signUp(session);
  const result = await call(post('/verify-email'), session, { email: EMAIL, code: liveCode });
  assert.equal(result.location, '/welcome');
  assert.deepEqual(phonesSaved, []);
});

test('verifying with the texted code saves the phone', async () => {
  const session = newSession();
  await signUp(session);
  const sent = await call(post('/resend-otp-sms'), session, { email: EMAIL });
  assert.equal(sent.body.ok, true);
  assert.deepEqual(textsSent, [PHONE]);
  await call(post('/verify-email'), session, { email: EMAIL, code: liveCode });
  assert.deepEqual(phonesSaved, [[31, PHONE]]);
});

test('a later emailed code no longer proves the phone', async () => {
  const session = newSession();
  await signUp(session);
  await call(post('/resend-otp-sms'), session, { email: EMAIL });
  await call(post('/resend-otp'), session, { email: EMAIL });
  await call(post('/verify-email'), session, { email: EMAIL, code: liveCode });
  assert.deepEqual(phonesSaved, []);
});

test('the texted code proves the phone only for the account it was sent for', async () => {
  const session = newSession();
  await signUp(session);
  await call(post('/resend-otp-sms'), session, { email: EMAIL });
  session.smsOtpProof.userId = 999;
  await call(post('/verify-email'), session, { email: EMAIL, code: liveCode });
  assert.deepEqual(phonesSaved, []);
});
