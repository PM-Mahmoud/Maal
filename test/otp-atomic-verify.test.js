'use strict';

// HEL-291: every one-time-code redemption is atomic, and a password chosen at
// signup is only activated by the code issued for that signup.
//
// The db functions are replaced by an in-memory model of their documented
// contract (db/users.js setOtp / consumeOtp), so these tests exercise the real
// routes and services deterministically. The SQL itself is exercised against a
// real Postgres in test/otp-atomic-verify-db.test.js (skipped without a DB).

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const bcrypt = require('bcryptjs');
const users = require('../db/users');
const { hashOtp } = require('../lib/otp-hash');
const waitlist = require('../services/waitlist-access');
const referrals = require('../services/referrals');
const otpEmail = require('../services/auth-otp-email');

const EMAIL = 'owner@example.invalid';
let accounts, codes, nextId, sentCodes;

beforeEach(() => { accounts = new Map(); codes = new Map(); nextId = 100; sentCodes = []; });

const byEmail = (email) => [...accounts.values()].find((a) => a.email === email) || null;

users.findUserByEmail = async (email) => byEmail(email);
users.createUser = async ({ email, name, passwordHash }) => {
  const account = { id: nextId++, email, name, password_hash: passwordHash || null, email_verified: false, two_factor_enabled: false };
  accounts.set(account.id, account);
  return account;
};
users.setOtp = async (userId, code, expiresAt, { pendingPasswordHash = null, keepPending = false } = {}) => {
  const previous = codes.get(userId);
  codes.set(userId, {
    hash: hashOtp(code),
    pending: keepPending ? (previous ? previous.pending : null) : pendingPasswordHash,
  });
};
// Model of the single-statement redemption: look up, delete and apply in one
// synchronous step, exactly as the database does under a row lock.
users.consumeOtp = async (email, code, { scopeUserId = null, passwordUserId = null } = {}) => {
  const account = byEmail(email);
  const row = account && codes.get(account.id);
  if (!row || row.hash !== hashOtp(code) || (scopeUserId != null && scopeUserId !== account.id)) return null;
  codes.delete(account.id);
  if (account.two_factor_enabled && scopeUserId == null && passwordUserId !== account.id) return { twoFactorBlocked: true };
  if (scopeUserId == null) {
    if (!account.email_verified) account.password_hash = row.pending;
    account.email_verified = true;
  }
  const { id, email: e, name, email_verified, two_factor_enabled } = account;
  return { user: { id, email: e, name, email_verified, two_factor_enabled } };
};
users.getOtpLockStatus = async () => null;
users.recordLogin = async () => {};
users.resetFailedAttempts = async () => {};
require('../db/otp-lockout').reserveOtpAttempt = async () => ({ allowed: true });
require('../db/otp-lockout').clearOtpFailures = async () => {};
waitlist.signupAccess = async () => ({ referral: null });
waitlist.recordJoined = async () => {};
referrals.onSignup = async () => {};
otpEmail.sendOtpEmail = async (email, name, code) => { sentCodes.push(code); };

const { requestSignup } = require('../services/signup-verification');
const auth = require('../routes/auth');

const post = (path) => auth.stack.find(({ route: r }) => r?.path === path && r.methods.post).route.stack.at(-1).handle;
const lastCode = () => sentCodes.at(-1);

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

const verify = (session, code) => call(post('/verify-email'), session, { email: EMAIL, code });
const passwordWorks = (password) => {
  const account = byEmail(EMAIL);
  return !!account.password_hash && bcrypt.compareSync(password, account.password_hash);
};

test('concurrent redemption of one code: only one request succeeds', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Fixture', password: 'OwnerPassword123?' });
  const code = lastCode();
  const [a, b] = [newSession(), newSession()];
  const [ra, rb] = await Promise.all([verify(a, code), verify(b, code)]);
  const winners = [ra, rb].filter((r) => r.location === '/welcome');
  const losers = [ra, rb].filter((r) => r.view === 'auth-verify-otp');
  assert.equal(winners.length, 1, 'exactly one request is signed in');
  assert.equal(losers.length, 1, 'the other is shown the wrong-code screen');
  assert.equal([a, b].filter((s) => s.userId).length, 1);
});

test('a signup password is not stored on the account before its code is redeemed', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Fixture', password: 'OwnerPassword123?' });
  assert.equal(byEmail(EMAIL).password_hash, null);
  assert.equal(byEmail(EMAIL).email_verified, false);
});

test('attacker pre-registers, owner verifies by sign-in code: attacker password is discarded', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Attacker', password: 'AttackerPassword1!' });
  const attackerCode = lastCode();
  const ownerSession = newSession();
  await call(post('/login/email-code'), ownerSession, { email: EMAIL });
  const loginCode = lastCode();
  assert.notEqual(loginCode, attackerCode);
  // The sign-in code replaced the signup code.
  assert.equal((await verify(newSession(), attackerCode)).view, 'auth-verify-otp');
  const result = await verify(ownerSession, loginCode);
  assert.ok(result.location, 'the owner is signed in');
  assert.equal(byEmail(EMAIL).email_verified, true);
  assert.equal(passwordWorks('AttackerPassword1!'), false);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('genuine signup verified from a different browser keeps its password', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  const otherBrowser = newSession();
  const result = await verify(otherBrowser, lastCode());
  assert.equal(result.location, '/welcome');
  assert.equal(otherBrowser.userId, byEmail(EMAIL).id);
  assert.equal(passwordWorks('OwnerPassword123?'), true);
});

test('a resend from the signup browser keeps the pending password; from any other browser it does not', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await call(post('/resend-otp'), signupBrowser, { email: EMAIL });
  await verify(newSession(), lastCode());
  assert.equal(passwordWorks('OwnerPassword123?'), true);

  accounts.clear(); codes.clear();
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await call(post('/resend-otp'), newSession(), { email: EMAIL });
  await verify(newSession(), lastCode());
  assert.equal(byEmail(EMAIL).email_verified, true);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('a repeat signup for an unverified email replaces the pending password and the earlier code', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'First', password: 'FirstPassword123?' });
  const firstCode = lastCode();
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Second', password: 'SecondPassword456?' });
  const secondCode = lastCode();
  assert.equal((await verify(newSession(), firstCode)).view, 'auth-verify-otp', 'the earlier code is invalid');
  assert.equal(byEmail(EMAIL).email_verified, false);
  await verify(newSession(), secondCode);
  assert.equal(passwordWorks('SecondPassword456?'), true);
  assert.equal(passwordWorks('FirstPassword123?'), false);
});

test('a passwordless repeat signup discards an earlier pending password', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'First', password: 'FirstPassword123?' });
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner' });
  await verify(newSession(), lastCode());
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('a verified account is untouched by a later sign-in code', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await verify(newSession(), lastCode());
  await call(post('/login/email-code'), newSession(), { email: EMAIL });
  await verify(newSession(), lastCode());
  assert.equal(passwordWorks('OwnerPassword123?'), true);
});
