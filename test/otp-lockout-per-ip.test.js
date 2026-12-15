'use strict';

// HEL-235: wrong one-time codes lock per (account, network), with a higher
// account-wide daily ceiling. A stranger guessing from one network must not
// stop the real owner signing in from another.

const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const users = require('../db/users');
const otpEmail = require('../services/auth-otp-email');
const lockoutDb = require('../db/otp-lockout');
const lib = require('../lib/otp-lockout');
const { ORIGIN_HEADER, createOriginLock } = require('../lib/origin-lock');

const CODE = '123456';
const owner = { id: 31, name: 'Fixture owner', email: 'owner@example.invalid', email_verified: true, two_factor_enabled: false };

// In-memory stand-in for db/otp-lockout.js with the same semantics as its SQL.
let events, cleared, now, sentCodes;
const stored = [];
function fakeReserve(userId, ipHash) {
  const t = now;
  const mine = events.filter((e) => e.userId === userId);
  const ipRecent = mine.filter((e) => e.ipHash === ipHash && e.at > t - lib.IP_WINDOW_MINUTES * 60000).sort((a, b) => b.at - a.at);
  const acctRecent = mine.filter((e) => e.at > t - lib.ACCOUNT_WINDOW_HOURS * 3600000).sort((a, b) => b.at - a.at);
  stored.push(ipHash);
  if (ipRecent.length < lib.IP_MAX && acctRecent.length < lib.ACCOUNT_MAX) {
    events.push({ userId, ipHash, at: t });
    return Promise.resolve({ allowed: true });
  }
  const candidates = [];
  if (ipRecent.length >= lib.IP_MAX) candidates.push(ipRecent[lib.IP_MAX - 1].at + lib.IP_WINDOW_MINUTES * 60000);
  if (acctRecent.length >= lib.ACCOUNT_MAX) candidates.push(acctRecent[lib.ACCOUNT_MAX - 1].at + lib.ACCOUNT_WINDOW_HOURS * 3600000);
  return Promise.resolve({ allowed: false, retryAt: new Date(Math.max(...candidates)) });
}
lockoutDb.reserveOtpAttempt = fakeReserve;
lockoutDb.clearOtpFailures = async (userId) => { cleared.push(userId); events = events.filter((e) => e.userId !== userId); };

users.findUserByEmail = async (email) => (email === owner.email ? owner : null);
users.consumeOtp = async (email, code) => (email === owner.email && code === CODE ? { user: owner } : null);
users.setOtp = async () => {};
users.clearOtp = async () => {};
users.markEmailVerified = async () => {};
users.recordLogin = async () => {};
otpEmail.sendOtpEmail = async (email) => { sentCodes.push(email); };

const realNow = Date.now;
Date.now = () => now;
const auth = require('../routes/auth');

beforeEach(() => { events = []; cleared = []; sentCodes = []; stored.length = 0; now = realNow.call(Date); });

function post(path) {
  return auth.stack.find(({ route }) => route?.path === path && route.methods.post).route.stack.at(-1).handle;
}
function newSession(extra = {}) {
  return { save(cb) { if (cb) cb(); }, regenerate(cb) { cb(); }, ...extra };
}
async function call(path, ip, body, session = newSession(), cloudIP) {
  const result = { status: 200, session };
  const req = { query: {}, body, session, headers: {}, socket: { remoteAddress: '192.0.2.1' }, ip };
  if (cloudIP) {
    const fixtureSecret = 'dummy-value-used-only-in-tests';
    req.headers[ORIGIN_HEADER.toLowerCase()] = fixtureSecret;
    req.headers['cf-connecting-ip'] = cloudIP;
    req.get = (header) => req.headers[header.toLowerCase()];
    createOriginLock(fixtureSecret)(req, {}, () => {});
  }
  await new Promise((resolve) => {
    const res = {
      status(c) { result.status = c; return this; },
      json(b) { result.body = b; resolve(); },
      render(view, locals) { result.view = view; result.locals = locals; resolve(); },
      redirect(l) { result.location = l; resolve(); },
    };
    Promise.resolve(post(path)(req, res)).then(() => setImmediate(resolve));
  });
  return result;
}
const verify = (ip, code) => call('/verify-email', ip, { email: owner.email, code });
const ATTACKER = '203.0.113.9';
const OWNER_IP = '198.51.100.7';
const unknown = (ip) => call('/verify-email', ip, { email: 'nobody@example.invalid', code: '000000' });

// Ignore only the input-derived email fields and compare the public response.
function publicFailure({ status, view, locals, body, location }) {
  const { email, maskedEmail, ...publicLocals } = locals;
  return { status, view, locals: publicLocals, body, location };
}

test('attacker network is locked after 5 wrong codes; owner network still signs in', async () => {
  const unknownFailure = await unknown(ATTACKER);
  assert.equal(unknownFailure.view, 'auth-verify-otp');
  assert.equal(unknownFailure.status, 200);
  assert.ok(unknownFailure.locals.error);
  for (let i = 0; i < 5; i++) {
    const r = await verify(ATTACKER, '000000');
    assert.deepEqual(publicFailure(r), publicFailure(unknownFailure));
  }
  const locked = await verify(ATTACKER, CODE);
  assert.deepEqual(publicFailure(locked), publicFailure(unknownFailure));
  assert.equal(locked.session.userId, undefined);

  const ok = await verify(OWNER_IP, CODE);
  assert.ok(ok.location, 'owner redirected after sign-in');
  assert.equal(ok.session.userId, owner.id);
});

test('the lock lifts for that network once 15 minutes have passed', async () => {
  for (let i = 0; i < 5; i++) await verify(ATTACKER, '000000');
  assert.equal((await verify(ATTACKER, CODE)).session.userId, undefined);
  now += 15 * 60000 + 1000;
  assert.ok((await verify(ATTACKER, CODE)).location);
});

test('account-wide ceiling blocks sign-in without disclosing the lock', async () => {
  for (let i = 0; i < lib.ACCOUNT_MAX; i++) {
    // a different network each time so no per-network lock applies
    events.push({ userId: owner.id, ipHash: lib.hashIp(`192.0.2.${i}`), at: now - i * 1000 });
  }
  const r = await verify(OWNER_IP, CODE);
  assert.deepEqual(publicFailure(r), publicFailure(await unknown(OWNER_IP)));
  assert.equal(r.session.userId, undefined);
  // Lifts once the 50th most recent failure is 24h old.
  now += 24 * 3600000 + 60000;
  assert.ok((await verify(OWNER_IP, CODE)).location);
});

test('a correct code clears the account failures on every network', async () => {
  await verify(ATTACKER, '000000');
  await verify(OWNER_IP, '000000');
  assert.equal(events.length, 2);
  const ok = await verify(OWNER_IP, CODE);
  assert.ok(ok.location);
  assert.deepEqual(cleared, [owner.id]);
  assert.equal(events.length, 0);
});

test('only a hash of the network address reaches the database', async () => {
  await verify(ATTACKER, '000000');
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0], ATTACKER);
  assert.match(stored[0], /^[0-9a-f]{64}$/);
  assert.equal(stored[0], lib.hashIp(ATTACKER));
  assert.notEqual(lib.hashIp(ATTACKER), lib.hashIp(OWNER_IP));
});

test('OTP attempts use the client address verified by the origin lock', async () => {
  await call('/verify-email', '192.0.2.10', { email: owner.email, code: CODE }, newSession(), OWNER_IP);
  assert.deepEqual(stored, [lib.hashIp(OWNER_IP)]);
});

test('equivalent IP addresses share a lockout key without grouping distinct IPv6 addresses', () => {
  assert.equal(lib.hashIp('::ffff:198.51.100.7'), lib.hashIp(OWNER_IP));
  assert.equal(lib.hashIp('2001:0DB8:0:0::7'), lib.hashIp('2001:db8::7'));
  assert.notEqual(lib.hashIp('2001:db8::7'), lib.hashIp('2001:db8::8'));
});

test('resending a code cannot reset the failure counts', async () => {
  for (let i = 0; i < lib.ACCOUNT_MAX; i++) {
    events.push({ userId: owner.id, ipHash: lib.hashIp(`192.0.2.${i}`), at: now });
  }
  const session = newSession({ otpPurpose: 'login', pendingEmail: owner.email });
  const r = await call('/resend-otp', ATTACKER, { email: owner.email }, session);
  assert.equal(r.status, 200);
  assert.equal(sentCodes.length, 1, 'a fresh code is still emailed');
  assert.equal(events.length, lib.ACCOUNT_MAX, 'failures untouched');
  assert.deepEqual(cleared, []);
  assert.equal((await verify(OWNER_IP, CODE)).session.userId, undefined);
});

test('unknown emails do not reserve any account attempts', async () => {
  await unknown(ATTACKER);
  assert.equal(stored.length, 0);
});

test('reserveOtpAttempt serialises per user inside one transaction', async () => {
  const path = require.resolve('../db/otp-lockout');
  const poolPath = require.resolve('../db/pool');
  const savedDb = require.cache[path];
  const savedPool = require.cache[poolPath];
  const calls = [];
  let released = 0;
  const makeClient = (insertRows, fail) => ({
    query: async (sql, params) => {
      calls.push({ sql: sql.trim().split(/\s+/).slice(0, 3).join(' '), params });
      if (fail && /^INSERT/.test(sql.trim())) throw new Error('boom');
      if (/^INSERT/.test(sql.trim())) return { rows: insertRows };
      if (/GREATEST/.test(sql)) return { rows: [{ retry_at: new Date(0) }] };
      return { rows: [] };
    },
    release: () => { released += 1; },
  });
  let nextClient;
  require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: { connect: async () => nextClient, query: async () => ({ rows: [] }) } };
  delete require.cache[path];
  try {
    const db = require('../db/otp-lockout');
    nextClient = makeClient([{ id: 1 }]);
    assert.deepEqual(await db.reserveOtpAttempt(7, 'h'), { allowed: true });
    assert.equal(calls[0].sql, 'BEGIN');
    assert.match(calls[1].sql, /pg_advisory_xact_lock/);
    assert.equal(calls[1].params[0], 'otp-failures:7');
    assert.equal(calls.at(-1).sql, 'COMMIT');
    for (const c of calls.slice(2, -1)) assert.equal(c.params[0], 7, 'every query is scoped to the user');

    calls.length = 0;
    nextClient = makeClient([]);
    const blocked = await db.reserveOtpAttempt(7, 'h');
    assert.equal(blocked.allowed, false);
    assert.equal(calls.at(-1).sql, 'COMMIT');

    calls.length = 0;
    nextClient = makeClient([], true);
    await assert.rejects(db.reserveOtpAttempt(7, 'h'), /boom/);
    assert.equal(calls.at(-1).sql, 'ROLLBACK');
    assert.equal(released, 3);
  } finally {
    if (savedPool) require.cache[poolPath] = savedPool; else delete require.cache[poolPath];
    if (savedDb) require.cache[path] = savedDb; else delete require.cache[path];
  }
});
