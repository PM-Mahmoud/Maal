'use strict';

// Signup is email-code only. Text-message codes (and the phone captured at
// signup) were removed with the SMS provider, so signup must never keep or
// save a phone number, and the SMS resend route must not exist.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const ejs = require('ejs');
const { INVITED_SIGNUP_PATH } = require('../lib/waitlist-gate');
const users = require('../db/users');
const waitlist = require('../services/waitlist-access');
const referrals = require('../services/referrals');
const referralDb = require('../db/referrals');
const otpEmail = require('../services/auth-otp-email');
const emailService = require('../services/email');

const EMAIL = 'new@example.invalid';
let account, emailsSent, notices, liveCode;

beforeEach(() => {
  account = null;
  emailsSent = [];
  notices = [];
  liveCode = null;
});

users.findUserByEmail = async (email) => (account && email === account.email ? account : null);
users.createUser = async ({ email, name }) => (account = { id: 31, email, name, email_verified: false, two_factor_enabled: false });
users.setOtp = async (userId, code) => { liveCode = code; return true; };
users.consumeOtp = async (email, code) => (code === liveCode && account && email === account.email ? { user: account } : null);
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
emailService.sendEmail = async (mail) => { notices.push(mail); };

const { requestSignup } = require('../services/signup-verification');
const auth = require('../routes/auth');

const route = (path, method) => auth.stack.find(({ route: r }) => r?.path === path && r.methods[method]);

function newSession() {
  return {
    save(cb) { if (cb) cb(); },
    regenerate(cb) { for (const k of Object.keys(this)) if (typeof this[k] !== 'function') delete this[k]; cb(); },
  };
}

async function call(handler, session, body, query = {}) {
  const result = { status: 200 };
  const req = { query, body, session, headers: {}, socket: { remoteAddress: '127.0.0.1' }, ip: '127.0.0.1' };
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
  await requestSignup({ session }, { email: EMAIL, name: 'Fixture', password: null, phone: '+61400000000' });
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
  await requestSignup({ session }, { email: EMAIL, name: 'Fixture' });
  assert.equal(account, null);
  assert.deepEqual(emailsSent, []);
  assert.deepEqual(notices.map((m) => m.subject), ['Your HelloMaal sign-up']);
  assert.equal(session.pendingEmail, EMAIL);
});

// HEL-347: the response must not show whether an address is invited or a member.
const signupRoutes = {
  '/signup': (email) => ({ name: 'Fixture', email, password: 'Str0ng-Passw0rd!' }),
  '/signup/email-code': (email) => ({ name: 'Fixture', email }),
};
for (const [path, body] of Object.entries(signupRoutes)) {
  test(`${path} answers the same for invited, uninvited and existing addresses`, async (t) => {
    const handler = route(path, 'post').route.stack.at(-1).handle;
    const attempt = async (email, { invited, member }) => {
      account = member ? { id: 32, email, name: 'Member', email_verified: true } : null;
      t.mock.method(waitlist, 'signupAccess', async () => (invited ? { referral: null } : null));
      const session = newSession();
      const { status, location, view } = await call(handler, session, body(email));
      return { status, location, view, purpose: session.otpPurpose, pending: session.pendingEmail === email, bound: !!session.signupBinding };
    };
    const slug = path.replace(/\W/g, '');
    const invited = await attempt(`invited-${slug}@example.invalid`, { invited: true });
    assert.equal(invited.location, '/verify-email');
    assert.equal(emailsSent.length, 1);
    assert.deepEqual(await attempt(`uninvited-${slug}@example.invalid`, { invited: false }), invited);
    assert.equal(account, null, 'no account is created without an invite');
    assert.deepEqual(await attempt(`member-${slug}@example.invalid`, { invited: false, member: true }), invited);
    assert.equal(emailsSent.length, 1, 'only the invited address gets a code');
    assert.deepEqual(notices.map((m) => m.subject), ['Your HelloMaal sign-up', 'Continue to HelloMaal']);
  });
}

// Someone who isn't invited hears it before typing anything, not after.
test('/signup shows the waitlist first, and the form only to people with an invite', async (t) => {
  const handler = route('/signup', 'get').route.stack.at(-1).handle;
  const gate = process.env.WAITLIST_GATE;
  t.after(() => { if (gate === undefined) delete process.env.WAITLIST_GATE; else process.env.WAITLIST_GATE = gate; });
  const html = async (query, session = {}) => {
    const { view, locals } = await call(handler, { ...newSession(), ...session }, {}, query);
    return ejs.renderFile(path.join(__dirname, '../views', `${view}.ejs`), locals);
  };
  const form = /id="account-form"/;
  delete process.env.WAITLIST_GATE;
  const closed = await html({});
  assert.doesNotMatch(closed, form);
  assert.doesNotMatch(closed, /auth\/google/);
  assert.match(closed, /href="\/waitlist\?src=signup"/);
  assert.ok(closed.includes(`href="${INVITED_SIGNUP_PATH}"`));
  assert.match(await html({ invited: '1' }), form);
  assert.match(await html({ blocked: 'disposable' }), form, 'an error still shows with the form');
  assert.match(await html({}, { referralCode: 'AAAAAAAA' }), form, 'a friend’s link is an invite');
  assert.match(await html({ invite: 'required' }), /Not on the list yet/);
  process.env.WAITLIST_GATE = 'off';
  assert.match(await html({}), form, 'open sign-ups go straight to the form');
});

test('invite and reminder emails open the form, not the waitlist page', () => {
  const { inviteEmail, reminderEmail } = require('../services/waitlist-emails');
  for (const make of [inviteEmail, reminderEmail]) {
    const mail = make({ name: 'Fixture', unsubscribeUrl: 'https://example.invalid/u' });
    assert.ok(mail.html.includes(INVITED_SIGNUP_PATH) && mail.text.includes(INVITED_SIGNUP_PATH));
  }
});

test('an uninvited address is emailed at most once a day', async (t) => {
  t.mock.method(waitlist, 'signupAccess', async () => null);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const signup = () => requestSignup({ session: newSession() }, { email: 'repeat@example.invalid', name: 'Fixture' });
  await signup();
  await signup();
  assert.equal(notices.length, 1);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  await signup();
  assert.equal(notices.length, 2);
});

test('the SMS resend and phone-change routes no longer exist', () => {
  assert.equal(route('/resend-otp-sms', 'post'), undefined);
  assert.equal(route('/api/account/phone/send-code', 'post'), undefined);
  assert.equal(route('/api/account/phone/verify', 'post'), undefined);
  assert.ok(route('/resend-otp', 'post'), 'email resend stays');
});
