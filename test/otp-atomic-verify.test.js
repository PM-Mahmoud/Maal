'use strict';

// HEL-291: every one-time-code redemption is atomic, and a password chosen at
// signup is only activated by the code issued for that signup, redeemed in the
// browser that chose the password.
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
users.setOtp = async (userId, code, expiresAt, {
  pendingPasswordHash = null, pendingBindingHash = null, keepPending = false, purpose = null, protectNonSignup = false, resend = false,
} = {}) => {
  const previous = codes.get(userId);
  if (protectNonSignup && previous && previous.expiresAt > Date.now() && previous.purpose !== 'signup') return false;
  let nextPurpose = purpose;
  if (resend && previous) nextPurpose = previous.purpose === 'signup' && !keepPending ? 'verify' : previous.purpose;
  codes.set(userId, {
    hash: hashOtp(code),
    pending: keepPending ? (previous ? previous.pending : null) : pendingPasswordHash,
    binding: keepPending ? (previous ? previous.binding : null) : (pendingPasswordHash ? pendingBindingHash : null),
    purpose: nextPurpose === undefined ? null : nextPurpose,
    expiresAt: expiresAt.getTime(),
  });
  return true;
};
// Model of the single-statement redemption: look up, delete and apply in one
// synchronous step, exactly as the database does under a row lock.
users.consumeOtp = async (email, code, { scopeUserId = null, passwordUserId = null, bindingHash = null } = {}) => {
  const account = byEmail(email);
  const row = account && codes.get(account.id);
  if (!row || row.hash !== hashOtp(code) || (scopeUserId != null && scopeUserId !== account.id)) return null;
  codes.delete(account.id);
  if (account.two_factor_enabled && scopeUserId == null && passwordUserId !== account.id) return { twoFactorBlocked: true };
  if (scopeUserId == null) {
    if (!account.email_verified) account.password_hash = row.binding && row.binding === bindingHash ? row.pending : null;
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

test('a signup verified in the browser that chose the password keeps it', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  const result = await verify(signupBrowser, lastCode());
  assert.equal(result.location, '/welcome');
  assert.equal(signupBrowser.userId, byEmail(EMAIL).id);
  assert.equal(passwordWorks('OwnerPassword123?'), true);
  assert.equal(signupBrowser.signupBinding, undefined, 'the binding does not outlive the signup');
});

test('a signup verified in a different browser confirms the email but activates no password', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  const otherBrowser = newSession();
  const result = await verify(otherBrowser, lastCode());
  assert.equal(result.location, '/welcome');
  assert.equal(otherBrowser.userId, byEmail(EMAIL).id);
  assert.equal(byEmail(EMAIL).email_verified, true);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('a resend from the signup browser keeps the pending password; from any other browser it does not', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await call(post('/resend-otp'), signupBrowser, { email: EMAIL });
  await verify(signupBrowser, lastCode());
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
  const secondBrowser = newSession();
  await requestSignup({ session: secondBrowser }, { email: EMAIL, name: 'Second', password: 'SecondPassword456?' });
  const secondCode = lastCode();
  assert.equal((await verify(newSession(), firstCode)).view, 'auth-verify-otp', 'the earlier code is invalid');
  assert.equal(byEmail(EMAIL).email_verified, false);
  await verify(secondBrowser, secondCode);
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
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await verify(signupBrowser, lastCode());
  await call(post('/login/email-code'), newSession(), { email: EMAIL });
  await verify(newSession(), lastCode());
  assert.equal(passwordWorks('OwnerPassword123?'), true);
});

// ── HEL-291 follow-up: a signup must not displace a live sign-in code ───────

const ATTACKER_PASSWORD = 'AttackerPassword1!';

test('attacker signup cannot replace the victim\'s live sign-in code; the attacker password never activates', async () => {
  const victim = await users.createUser({ email: EMAIL, name: 'Owner' });
  const victimSession = newSession();
  await call(post('/login/email-code'), victimSession, { email: EMAIL });
  const loginCode = lastCode();
  const before = sentCodes.length;
  const attackerSession = newSession();
  assert.equal(await requestSignup({ session: attackerSession }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD }), true);
  assert.equal(sentCodes.length, before, 'no new code is emailed');
  assert.equal(codes.get(victim.id).purpose, 'login');
  assert.equal(codes.get(victim.id).pending, null, 'no pending password is written');
  const result = await verify(victimSession, loginCode);
  assert.ok(result.location, 'the victim\'s own code still works');
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('once the sign-in code has expired, a signup can issue its own code again', async () => {
  const victim = await users.createUser({ email: EMAIL, name: 'Owner' });
  await users.setOtp(victim.id, '123456', new Date(Date.now() - 1000), { purpose: 'login' });
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  assert.equal(codes.get(victim.id).purpose, 'signup');
});

test('a genuine signup keeps its password in its own browser, and purposes are recorded', async () => {
  const signupBrowser = newSession();
  await requestSignup({ session: signupBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  assert.equal(codes.get(byEmail(EMAIL).id).purpose, 'signup');
  await verify(signupBrowser, lastCode());
  assert.equal(passwordWorks('OwnerPassword123?'), true);
  await call(post('/login/email-code'), newSession(), { email: EMAIL });
  assert.equal(codes.get(byEmail(EMAIL).id).purpose, 'login');
});

test('signup gives the same result and session state for unverified, verified, live-sign-in-code and unknown addresses', async () => {
  const outcome = async (prepare) => {
    accounts.clear(); codes.clear();
    await prepare();
    const session = newSession();
    const result = await requestSignup({ session }, { email: EMAIL, name: 'Someone', password: 'SomePassword123?' });
    return { result, pendingEmail: session.pendingEmail, otpPurpose: session.otpPurpose, session };
  };
  const unknown = await outcome(async () => {});
  const unverified = await outcome(async () => { await users.createUser({ email: EMAIL, name: 'X' }); });
  const verified = await outcome(async () => { (await users.createUser({ email: EMAIL, name: 'X' })).email_verified = true; });
  const liveLogin = await outcome(async () => {
    const u = await users.createUser({ email: EMAIL, name: 'X' });
    await users.setOtp(u.id, '123456', new Date(Date.now() + 60000), { purpose: 'login' });
  });
  for (const o of [unverified, verified, liveLogin]) {
    assert.deepEqual(
      { result: o.result, pendingEmail: o.pendingEmail, otpPurpose: o.otpPurpose, keys: Object.keys(o.session).sort() },
      { result: unknown.result, pendingEmail: unknown.pendingEmail, otpPurpose: unknown.otpPurpose, keys: Object.keys(unknown.session).sort() },
    );
  }
});

// ── HEL-291 follow-up 2: codes are labelled by how they were issued ─────────

test('bypass (a): a live verification code from password-login of an unverified account is not replaceable by a signup', async () => {
  const victim = await users.createUser({ email: EMAIL, name: 'Owner' });
  victim.password_hash = bcrypt.hashSync('LegacyPassword1!', 4);
  // /login (unverified) and /api/auth/login both write purpose 'verify' with no pending password.
  await users.setOtp(victim.id, '246810', new Date(Date.now() + 60000), { purpose: 'verify' });
  const before = sentCodes.length;
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD });
  assert.equal(sentCodes.length, before);
  assert.equal(codes.get(victim.id).pending, null);
  assert.equal(codes.get(victim.id).purpose, 'verify');
  await verify(newSession(), '246810');
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
});

test('bypass (b): a signed-out resend cannot relabel a live sign-in code so a signup can replace it', async () => {
  const victim = await users.createUser({ email: EMAIL, name: 'Owner' });
  const victimSession = newSession();
  await call(post('/login/email-code'), victimSession, { email: EMAIL });
  await call(post('/resend-otp'), newSession(), { email: EMAIL }); // anyone, signed out
  assert.equal(codes.get(victim.id).purpose, 'login', 'resend keeps the existing purpose');
  const before = sentCodes.length;
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD });
  assert.equal(sentCodes.length, before, 'signup is skipped');
  await verify(newSession(), lastCode());
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('an attacker who has a signup session cannot use its resend to relabel a live sign-in code either', async () => {
  const attackerSession = newSession();
  await requestSignup({ session: attackerSession }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD });
  const victim = byEmail(EMAIL);
  await call(post('/login/email-code'), newSession(), { email: EMAIL }); // victim's code replaces the attacker's
  await call(post('/resend-otp'), attackerSession, { email: EMAIL });    // keepPending resend from the signup session
  assert.equal(codes.get(victim.id).purpose, 'login');
  assert.equal(codes.get(victim.id).pending, null);
  await requestSignup({ session: attackerSession }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD });
  await verify(newSession(), lastCode());
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
});

test('a resend from an unrelated browser turns a signup row into a plain verification code', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await call(post('/resend-otp'), newSession(), { email: EMAIL });
  assert.equal(codes.get(byEmail(EMAIL).id).purpose, 'verify');
  assert.equal(codes.get(byEmail(EMAIL).id).pending, null);
});

test('only a password-carrying signup is labelled signup; a passwordless signup is a verification code', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Owner' });
  assert.equal(codes.get(byEmail(EMAIL).id).purpose, 'verify');
  const before = sentCodes.length;
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Attacker', password: ATTACKER_PASSWORD });
  assert.equal(sentCodes.length, before, 'a live passwordless signup code is not replaced by a password-carrying one');
  await verify(newSession(), lastCode());
  assert.equal(byEmail(EMAIL).password_hash, null);
});

// ── HEL-291: the pending password is bound to the browser that chose it ─────

test('takeover attempt: a stranger signs up after the owner; the owner enters the latest code and the stranger password never activates', async () => {
  const ownerBrowser = newSession();
  await requestSignup({ session: ownerBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  const ownerCode = lastCode();
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Stranger', password: ATTACKER_PASSWORD });
  assert.equal((await verify(ownerBrowser, ownerCode)).view, 'auth-verify-otp', 'the first code was replaced');
  const result = await verify(ownerBrowser, lastCode());
  assert.equal(result.location, '/welcome');
  assert.equal(ownerBrowser.userId, byEmail(EMAIL).id);
  assert.equal(byEmail(EMAIL).email_verified, true);
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
  assert.equal(byEmail(EMAIL).password_hash, null, 'no password is active; the owner sets one later');
});

test('takeover attempt: the owner resending from their own browser does not activate the stranger password', async () => {
  const ownerBrowser = newSession();
  await requestSignup({ session: ownerBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Stranger', password: ATTACKER_PASSWORD });
  await call(post('/resend-otp'), ownerBrowser, { email: EMAIL });
  assert.ok((await verify(ownerBrowser, lastCode())).location);
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
  assert.equal(byEmail(EMAIL).password_hash, null);
});

test('a stranger who signed up first cannot have their password activated by the owner signing up afterwards', async () => {
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Stranger', password: ATTACKER_PASSWORD });
  const strangerCode = lastCode();
  // The owner enters the code already in their inbox, in their own browser.
  const ownerBrowser = newSession();
  assert.ok((await verify(ownerBrowser, strangerCode)).location);
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
  assert.equal(byEmail(EMAIL).password_hash, null);

  accounts.clear(); codes.clear();
  await requestSignup({ session: newSession() }, { email: EMAIL, name: 'Stranger', password: ATTACKER_PASSWORD });
  await requestSignup({ session: ownerBrowser }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  assert.ok((await verify(ownerBrowser, lastCode())).location);
  assert.equal(passwordWorks('OwnerPassword123?'), true);
  assert.equal(passwordWorks(ATTACKER_PASSWORD), false);
});

test('a browser binding only counts for the address it signed up with', async () => {
  const { signupBindingHash } = require('../services/signup-verification');
  const session = newSession();
  await requestSignup({ session }, { email: EMAIL, name: 'Owner', password: 'OwnerPassword123?' });
  assert.equal(typeof signupBindingHash(session, EMAIL), 'string');
  assert.equal(signupBindingHash(session, EMAIL.toUpperCase()), signupBindingHash(session, EMAIL));
  assert.equal(signupBindingHash(session, 'someone-else@example.invalid'), null);
  assert.equal(signupBindingHash(newSession(), EMAIL), null);
  assert.equal(codes.get(byEmail(EMAIL).id).binding, signupBindingHash(session, EMAIL));
  assert.notEqual(codes.get(byEmail(EMAIL).id).binding, session.signupBinding.value, 'only an HMAC is stored');

  // A passwordless signup carries no binding and clears one left in the session.
  await requestSignup({ session }, { email: EMAIL, name: 'Owner' });
  assert.equal(session.signupBinding, undefined);
  assert.equal(codes.get(byEmail(EMAIL).id).binding, null);
});
