'use strict';

// HEL-232: one-time codes are stored as an HMAC, and the JSON password login
// applies the same email-verification and 2FA rules as the form login.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { pool } = require('../db/auth');
const users = require('../db/users');
const passwordAuth = require('../services/password-auth');
const otpEmail = require('../services/auth-otp-email');
const { hashOtp } = require('../lib/otp-hash');

const queries = [];
let resultRows = [];
pool.query = async (sql, params) => {
  queries.push({ sql, params });
  return { rows: queries.length === 1 ? resultRows : [] };
};

// Keep the real OTP functions for the storage tests; the route tests stub them.
const real = { setOtp: users.setOtp, consumeOtp: users.consumeOtp };

test('a code is stored only as its HMAC', async () => {
  queries.length = 0;
  await real.setOtp(7, '482913', new Date(Date.now() + 60_000));
  const [{ sql, params }] = queries;
  assert.match(sql, /INSERT INTO user_otp_codes/);
  assert.ok(!params.includes('482913'), 'plain code must not reach the database');
  assert.equal(params[1], hashOtp('482913'));
  assert.match(params[1], /^[0-9a-f]{64}$/);
});

test('a missing match grants no identity and does not trigger legacy cleanup', async () => {
  queries.length = 0;
  assert.equal(await real.consumeOtp('member@example.invalid', ' 482913 '), null);
  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0].params, ['member@example.invalid', hashOtp('482913'), null, null]);
});

test('a consumed code requiring password proof grants no identity', async () => {
  queries.length = 0;
  resultRows = [{ id: 7, password_required: true }];
  try {
    assert.deepEqual(await real.consumeOtp('member@example.invalid', '482913'), { passwordRequired: true });
    assert.equal(queries.length, 2);
    assert.match(queries[1].sql, /otp_code = NULL/);
    assert.deepEqual(queries[1].params, [7]);
  } finally {
    resultRows = [];
  }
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
