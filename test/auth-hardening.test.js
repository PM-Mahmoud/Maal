'use strict';

// HEL-232: one-time codes are stored as an HMAC, and the JSON password login
// applies the same email-verification and 2FA rules as the form login.

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { test } = require('node:test');
const { pool } = require('../db/auth');
const users = require('../db/users');
const passwordAuth = require('../services/password-auth');
const otpEmail = require('../services/auth-otp-email');
const { hashOtp } = require('../lib/otp-hash');

const queries = [];
pool.query = async (sql, params) => { queries.push({ sql, params }); return { rows: [] }; };

// Keep the real OTP functions for the storage tests; the route tests stub them.
const real = { setOtp: users.setOtp, consumeOtp: users.consumeOtp, clearOtp: users.clearOtp };

test('a code is stored only as its HMAC', async () => {
  queries.length = 0;
  await real.setOtp(7, '482913', new Date(Date.now() + 60_000));
  const [{ sql, params }] = queries;
  assert.match(sql, /INSERT INTO user_otp_codes/);
  assert.ok(!params.includes('482913'), 'plain code must not reach the database');
  assert.equal(params[1], hashOtp('482913'));
  assert.match(params[1], /^[0-9a-f]{64}$/);
});

test('a code is redeemed in one statement by its HMAC, scoped to the email', async () => {
  queries.length = 0;
  await real.consumeOtp('member@example.invalid', ' 482913 ');
  assert.equal(queries.length, 1, 'check and burn must be a single statement');
  const [{ sql, params }] = queries;
  assert.match(sql, /DELETE FROM user_otp_codes/);
  assert.match(sql, /RETURNING/);
  assert.deepEqual(params, ['member@example.invalid', hashOtp('482913'), null, null, null, null]);
});

test('clearing a code removes it and blanks the legacy plain column', async () => {
  queries.length = 0;
  await real.clearOtp(7);
  assert.match(queries[0].sql, /DELETE FROM user_otp_codes WHERE user_id = \$1/);
  assert.match(queries[1].sql, /otp_code = NULL/);
  assert.ok(queries.every(({ params }) => params[0] === 7));
});

test('the HMAC depends on the server key', () => {
  const before = hashOtp('111111');
  process.env.OTP_HMAC_KEY = 'another-key-for-test';
  assert.notEqual(hashOtp('111111'), before);
  delete process.env.OTP_HMAC_KEY;
});

// ── JSON login ──────────────────────────────────────────────────────────────
const unverified = { id: 31, name: 'Fixture', email: 'new@example.invalid', email_verified: false, two_factor_enabled: false };
const verified = { id: 32, name: 'Fixture', email: 'ok@example.invalid', email_verified: true, two_factor_enabled: false };
const issued = [];
const mailed = [];
users.setOtp = async (userId) => { issued.push(userId); };
users.resetFailedAttempts = async () => {};
users.recordLogin = async () => {};
passwordAuth.verifyPasswordLogin = async (email) => [unverified, verified].find((u) => u.email === email) || null;
otpEmail.sendOtpEmail = async (email) => { mailed.push(email); };
const api = require('../routes/api');
const login = api.stack.find(({ route }) => route?.path === '/auth/login' && route.methods.post).route.stack.at(-1).handle;

async function callLogin(email) {
  const session = { save(cb) { cb(); }, regenerate(cb) { cb(); } };
  const out = { status: 200 };
  await login({ body: { email, password: 'fixture-password' }, session, ip: '127.0.0.1' }, {
    status(code) { out.status = code; return this; },
    json(body) { out.body = body; },
  });
  return { out, session };
}

test('the JSON login does not sign in an unverified address', async () => {
  const { out, session } = await callLogin(unverified.email);
  assert.equal(session.userId, undefined);
  assert.equal(out.status, 202);
  assert.equal(out.body.requiresVerification, true);
  assert.equal(session.otpPurpose, 'verify');
  assert.deepEqual(issued, [unverified.id]);
  assert.deepEqual(mailed, [unverified.email]);
});

test('the JSON login still signs in a verified address without 2FA', async () => {
  const { out, session } = await callLogin(verified.email);
  assert.equal(session.userId, verified.id);
  assert.equal(out.body.user.id, verified.id);
});

// ── Google OAuth callback ───────────────────────────────────────────────────
const googleCallback = require('../routes/oauth').stack
  .find(({ route }) => route?.path === '/auth/google/callback').route.stack[0].handle;

async function callGoogleCallback(query, session) {
  let location;
  await googleCallback({ query: { code: 'fixture-code', ...query }, session }, {
    redirect(path) { location = path; },
  });
  return location;
}

test('Google callback requires a nonempty state matching the browser session', async (t) => {
  const exchange = t.mock.method(https, 'request', () => { throw new Error('unexpected token exchange'); });
  for (const [query, session] of [
    [{}, {}],
    [{ state: '' }, { oauthState: '' }],
    [{ state: 'issued' }, {}],
    [{ state: ['issued', 'issued'] }, { oauthState: 'issued' }],
    [{ state: 'different' }, { oauthState: 'issued' }],
  ]) {
    assert.equal(await callGoogleCallback(query, session), '/login?error=invalid_state');
  }
  assert.equal(exchange.mock.callCount(), 0);
});

test('Google callback saves state removal before exchanging the code', async (t) => {
  let savedSession;
  let sessionAtExchange;
  let payload;
  const session = {
    oauthState: 'issued',
    oauthBase: 'https://app.example.invalid',
    oauthFromSignup: true,
    userId: 42,
    save(cb) {
      setImmediate(() => {
        savedSession = JSON.parse(JSON.stringify(this));
        cb();
      });
    },
  };
  const exchange = t.mock.method(https, 'request', (_options, onResponse) => {
    sessionAtExchange = savedSession;
    const request = new EventEmitter();
    request.write = (body) => { payload = new URLSearchParams(body); };
    request.end = () => {
      const response = new EventEmitter();
      onResponse(response);
      response.emit('data', '{}'); // Simulate a response without an access token.
      response.emit('end');
    };
    return request;
  });
  assert.equal(await callGoogleCallback({ state: 'issued' }, session), '/login?error=google_token_failed');
  assert.deepEqual(sessionAtExchange, { userId: 42 });
  assert.equal(payload.get('redirect_uri'), 'https://app.example.invalid/auth/google/callback');
  assert.equal(await callGoogleCallback({ state: 'issued' }, savedSession), '/login?error=invalid_state');
  assert.equal(exchange.mock.callCount(), 1);
});

test('Google callback stops if state removal cannot be saved', async (t) => {
  const exchange = t.mock.method(https, 'request', () => { throw new Error('unexpected token exchange'); });
  t.mock.method(console, 'error', () => {});
  const session = { oauthState: 'issued', save: (cb) => cb(new Error('session unavailable')) };
  assert.equal(await callGoogleCallback({ state: 'issued' }, session), '/login?error=google_failed');
  assert.equal(exchange.mock.callCount(), 0);
});
