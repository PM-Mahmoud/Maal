'use strict';
// Deterministic tests for routes/account-security.js (Settings → Security, email 2FA):
// enabling requires a verified emailed code, disabling requires re-auth, wrong
// codes count towards the existing OTP lock, and every DB call uses the session
// user. No database, email or network: fake users db + loopback HTTP server.

const assert = require('assert');
const http = require('http');
const express = require('express');
const sec = require('../routes/account-security');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }

const noLimit = (_req, _res, next) => next();
const limiters = { otpLimiter: noLimit, authLimiter: noLimit };

function fakeUsers({ twoFactor = false, passwordHash = 'hash:pw', email = 'mahmoud@example.com', provider = 'credentials' } = {}) {
  const state = { id: 7, provider, email, two_factor_enabled: twoFactor, password_hash: passwordHash, credential_version: 8, otp: null, otpExp: 0, attempts: 0, lockedUntil: null, calls: [] };
  const log = (name, args) => state.calls.push({ name, args });
  return {
    state,
    findUserById: async (id) => { log('findUserById', [id]); return id === state.id ? { id: state.id, email: state.email, two_factor_enabled: state.two_factor_enabled, provider: state.provider } : null; },
    findUserByEmail: async (e) => { log('findUserByEmail', [e]); return e === state.email ? { id: state.id, email: state.email, password_hash: state.password_hash, credential_version: state.credential_version } : null; },
    setOtp: async (id, code, exp, opts) => { log('setOtp', [id]); state.otp = code; state.otpPurpose = opts.purpose; state.otpExp = exp.getTime(); },
    getOtpLockStatus: async (id) => { log('getOtpLockStatus', [id]); return { otp_attempts: state.attempts, otp_locked_until: state.lockedUntil }; },
    withSecurityAttempt: async (id, verify) => {
      log('withSecurityAttempt', [id]);
      if (id !== state.id) return 'missing';
      const outcome = await verify(state, state.lockedUntil > new Date(), {
        consumeOtp: async (code, { purpose = null } = {}) => {
          if (code !== state.otp || state.otpExp <= Date.now()) return false;
          if (purpose && purpose !== state.otpPurpose) return false;
          state.otp = null;
          return true;
        },
        setTwoFactor: async (on) => {
          if (state.resetDuringChange) return false;
          state.two_factor_enabled = on;
          return true;
        },
        // A reset finishing mid-change wins: the conditional write returns null.
        setPasswordHash: async (hash) => {
          if (state.resetDuringChange) return null;
          state.password_hash = hash;
          return 9;
        },
      });
      if (outcome === 'wrong' && ++state.attempts >= 5) {
        state.lockedUntil = new Date(Date.now() + 15 * 60 * 1000);
        return 'newly_locked';
      }
      if (outcome === 'success') {
        state.attempts = 0;
        state.lockedUntil = null;
      }
      return outcome;
    },
  };
}

async function withServer(router, userId, fn, { app: fromApp = false } = {}) {
  const app = express();
  app.use(express.json());
  const session = userId ? { userId, save: (cb) => cb() } : {};
  app.use((req, _res, next) => { req.session = fromApp ? { userId } : session; if (fromApp) req.appSignIn = { id: '3' }; next(); });
  app.use('/api', router);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/security/2fa`;
  const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  try { await fn({ base, post, session }); } finally { await new Promise((r) => server.close(r)); }
}

function build(users, extra = {}) {
  const sent = [];
  const inbox = [];
  const swept = [];
  const iphonesOut = [];
  const router = sec.createAccountSecurityRouter({
    users, limiters,
    bcrypt: { compare: async (pw, hash) => hash === `hash:${pw}`, hash: async (pw) => `hash:${pw}` },
    sessions: { destroyUserSessions: async (id, keep) => { swept.push([id, keep]); return 1; } },
    appSignIns: { removeAll: async (id) => { iphonesOut.push(id); return 1; } },
    sendEmail: async (m) => { sent.push(m); },
    createNotification: async (id, type, title) => { inbox.push([id, type, title]); },
    generateCode: () => '123456',
    ...extra,
  });
  router.inbox = inbox;
  router.swept = swept;
  router.iphonesOut = iphonesOut;
  return { router, sent };
}

// ─── Pure helpers ────────────────────────────────────────────────────────────
test('maskEmail hides most of the local part', () => {
  assert.strictEqual(sec.maskEmail('mahmoud@example.com'), 'ma•••••@example.com');
  assert.strictEqual(sec.maskEmail('ab@x.au'), 'a•@x.au');
  assert.strictEqual(sec.maskEmail('nope'), '');
});

test('normaliseCode accepts six digits with optional space/dash only', () => {
  assert.strictEqual(sec.normaliseCode('123456'), '123456');
  assert.strictEqual(sec.normaliseCode('123 456'), '123456');
  assert.strictEqual(sec.normaliseCode('123-456'), '123456');
  for (const bad of ['12345', '1234567', 'abcdef', '', null, undefined, {}, "1' OR '1"]) assert.strictEqual(sec.normaliseCode(bad), null, String(bad));
});

// ─── Router ──────────────────────────────────────────────────────────────────
test('401 without a session on every endpoint', async () => {
  const { router } = build(fakeUsers());
  await withServer(router, null, async ({ base, post }) => {
    assert.strictEqual((await fetch(base)).status, 401);
    for (const p of ['/start', '/confirm', '/disable']) assert.strictEqual((await post(p, {})).status, 401, p);
  });
});

test('status reports email method, masked address, password presence — never the raw email', async () => {
  const { router } = build(fakeUsers());
  await withServer(router, 7, async ({ base }) => {
    const j = await (await fetch(base)).json();
    assert.deepStrictEqual({ enabled: j.enabled, method: j.method, hasPassword: j.hasPassword }, { enabled: false, method: 'email', hasPassword: true });
    assert.ok(!JSON.stringify(j).includes('mahmoud@'));
  });
});

test('enable: code emailed, wrong code rejected, right code turns 2FA on for the session user', async () => {
  const users = fakeUsers();
  const { router, sent } = build(users);
  await withServer(router, 7, async ({ post }) => {
    // Confirm before start → no pending request.
    assert.strictEqual((await post('/confirm', { code: '123456' })).status, 400);
    const s = await post('/start', { purpose: 'enable' });
    assert.strictEqual(s.status, 200);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].to, 'mahmoud@example.com');
    assert.ok(sent[0].text.includes('123456'));
    const wrong = await post('/confirm', { code: '000000' });
    assert.strictEqual(wrong.status, 400);
    assert.strictEqual((await wrong.json()).code, 'wrong_code');
    assert.strictEqual(users.state.two_factor_enabled, false);
    const ok = await post('/confirm', { code: '123 456' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(users.state.two_factor_enabled, true);
    assert.strictEqual(users.state.otp, null, 'code is single-use');
    assert.strictEqual(users.state.attempts, 0);
    assert.strictEqual(sent.length, 2);
    assert.match(sent[1].subject, /verification is on/);
    assert.deepStrictEqual(router.inbox, [[7, 'security', 'Two-step verification is on']]);
    // Replay of the same code fails (pending request cleared).
    assert.strictEqual((await post('/confirm', { code: '123456' })).status, 400);
  });
  assert.ok(users.state.calls.every((c) => c.name === 'findUserByEmail' || c.args[0] === 7), 'every id-keyed call uses the session user');
});

test('five wrong codes lock verification (429), even with the right code afterwards', async () => {
  const users = fakeUsers();
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    await post('/start', { purpose: 'enable' });
    let last;
    for (let i = 0; i < 5; i++) last = await post('/confirm', { code: '999999' });
    assert.strictEqual(last.status, 429);
    assert.strictEqual((await post('/confirm', { code: '123456' })).status, 429);
    assert.strictEqual(users.state.two_factor_enabled, false);
    assert.strictEqual((await post('/start', { purpose: 'enable' })).status, 429);
  });
});

test('expired request is rejected', async () => {
  const users = fakeUsers();
  let t = Date.now();
  const { router } = build(users, { now: () => t });
  await withServer(router, 7, async ({ post }) => {
    await post('/start', { purpose: 'enable' });
    t += sec.CODE_TTL_MS + 1000;
    const r = await post('/confirm', { code: '123456' });
    assert.strictEqual(r.status, 400);
    assert.strictEqual((await r.json()).code, 'expired');
    assert.strictEqual(users.state.two_factor_enabled, false);
  });
});

test('disable needs the password for password accounts; wrong password counts towards the lock', async () => {
  const users = fakeUsers({ twoFactor: true });
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    const viaCode = await post('/start', { purpose: 'disable' });
    assert.strictEqual(viaCode.status, 400);
    assert.strictEqual((await viaCode.json()).code, 'password_required');
    const wrong = await post('/disable', { password: 'nope' });
    assert.strictEqual(wrong.status, 400);
    assert.strictEqual(users.state.attempts, 1);
    assert.strictEqual(users.state.two_factor_enabled, true);
    const ok = await post('/disable', { password: 'pw' });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(users.state.two_factor_enabled, false);
  });
});

test('password-less (Google) accounts disable with an emailed code instead', async () => {
  const users = fakeUsers({ twoFactor: true, passwordHash: null });
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    assert.strictEqual((await post('/disable', { password: 'x' })).status, 400);
    assert.strictEqual((await post('/start', { purpose: 'disable' })).status, 200);
    assert.strictEqual((await post('/confirm', { code: '123456' })).status, 200);
    assert.strictEqual(users.state.two_factor_enabled, false);
  });
});

test('start rejects unknown purposes and no-op transitions', async () => {
  const { router } = build(fakeUsers({ twoFactor: true }));
  await withServer(router, 7, async ({ post }) => {
    assert.strictEqual((await post('/start', { purpose: 'toggle' })).status, 400);
    assert.strictEqual((await post('/start', { purpose: 'enable' })).status, 409);
  });
});

test('2FA change signs out the other devices of the same user only', async () => {
  const users = fakeUsers();
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    await post('/start', { purpose: 'enable' });
    assert.strictEqual((await post('/confirm', { code: '123456' })).status, 200);
    assert.deepStrictEqual(router.swept.map((s) => s[0]), [7]);
    assert.deepStrictEqual(router.iphonesOut, [7], 'two-step changes sign iPhones out too');
  });
});

async function postPassword(router, userId, body) {
  let out;
  await withServer(router, userId, async ({ base, session }) => {
    const r = await fetch(base.replace('/2fa', '/password'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    out = { status: r.status, json: await r.json(), session };
  });
  return out;
}

test('change password: 401 signed out; rules, match and current password checked', async () => {
  const users = fakeUsers();
  const { router } = build(users);
  assert.strictEqual((await postPassword(router, null, {})).status, 401);
  const weak = await postPassword(router, 7, { current: 'pw', password: 'short', confirm: 'short' });
  assert.strictEqual(weak.status, 400);
  assert.ok(weak.json.fields.password);
  const mismatch = await postPassword(router, 7, { current: 'pw', password: 'NewPass-123', confirm: 'NewPass-124' });
  assert.ok(mismatch.json.fields.confirm);
  const wrong = await postPassword(router, 7, { current: 'nope', password: 'NewPass-123', confirm: 'NewPass-123' });
  assert.strictEqual(wrong.status, 400);
  assert.strictEqual(wrong.json.code, 'wrong_password');
  assert.strictEqual(users.state.attempts, 1, 'wrong current password counts towards the lock');
  assert.strictEqual(users.state.password_hash, 'hash:pw', 'unchanged');
  assert.strictEqual(router.swept.length, 0);
});

test('change password: success re-hashes, resets attempts and signs out other devices', async () => {
  const users = fakeUsers();
  const { router, sent } = build(users);
  const ok = await postPassword(router, 7, { current: 'pw', password: 'NewPass-123', confirm: 'NewPass-123' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(users.state.password_hash, 'hash:NewPass-123');
  assert.deepStrictEqual(router.swept.map((s) => s[0]), [7]);
  assert.deepStrictEqual(router.iphonesOut, [7]);
  assert.deepStrictEqual(sent.map((m) => [m.to, m.subject]), [['mahmoud@example.com', 'Your HelloMaal password was changed']]);
  assert.deepStrictEqual(router.inbox, [[7, 'security', 'Your password was changed']]);
  assert.strictEqual(ok.session.credentialVersion, 9, 'this browser keeps its session at the new credential version');
  assert.ok(users.state.calls.some((c) => c.name === 'withSecurityAttempt' && c.args[0] === 7));
});

test('change password: a reset that lands during the change wins, and this session is not refreshed', async () => {
  const users = fakeUsers();
  users.state.resetDuringChange = true;
  const { router } = build(users);
  const r = await postPassword(router, 7, { current: 'pw', password: 'NewPass-123', confirm: 'NewPass-123' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.json.code, 'credentials_changed');
  assert.strictEqual(users.state.password_hash, 'hash:pw', 'the stale change is not written');
  assert.strictEqual(r.session.credentialVersion, undefined, 'the stale session is not moved to the new version');
  assert.deepStrictEqual(router.inbox, [], 'and no notice says it did');
  assert.deepStrictEqual(router.swept, [], 'no other devices are signed out by a change that did not happen');
  assert.strictEqual(users.state.attempts, 0, 'not counted as a wrong attempt');
});

test('change password: locked accounts and Google-only accounts are refused', async () => {
  const locked = fakeUsers();
  locked.state.lockedUntil = new Date(Date.now() + 60000);
  assert.strictEqual((await postPassword(build(locked).router, 7, { current: 'pw', password: 'NewPass-123', confirm: 'NewPass-123' })).status, 429);
  const google = fakeUsers({ passwordHash: null });
  const r = await postPassword(build(google).router, 7, { current: 'x', password: 'NewPass-123', confirm: 'NewPass-123' });
  assert.strictEqual(r.json.code, 'no_password');
});

test('no password and no Google: two-step can’t be turned on until a password is set', async () => {
  const links = [];
  const { router } = build(fakeUsers({ passwordHash: null }), { sendResetLink: async (to) => { links.push(to); } });
  await withServer(router, 7, async ({ base, post }) => {
    const status = await (await fetch(base)).json();
    assert.deepStrictEqual([status.hasPassword, status.google], [false, false]);
    const r = await post('/start', { purpose: 'enable' });
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await r.json()).code, 'password_needed');
    const setup = await fetch(base.replace('/2fa', '/password/setup'), { method: 'POST' });
    assert.deepStrictEqual(await setup.json(), { ok: true, sentTo: 'ma•••••@example.com' });
    assert.deepStrictEqual(links, ['mahmoud@example.com'], 'the link only goes to the session user’s own address');
  });
});

test('the password link is refused for an account that has one; Google members can use two-step', async () => {
  const { router } = build(fakeUsers(), { sendResetLink: async () => assert.fail('no link') });
  await withServer(router, 7, async ({ base }) => {
    assert.strictEqual((await fetch(base.replace('/2fa', '/password/setup'), { method: 'POST' })).status, 409);
  });
  const google = build(fakeUsers({ passwordHash: null, provider: 'google' }));
  await withServer(google.router, 7, async ({ post }) => {
    assert.strictEqual((await post('/start', { purpose: 'enable' })).status, 200);
  });
});

test('withSecurityAttempt serialises per account with an advisory lock, not a users row lock', async () => {
  const pool = require('../db/pool');
  const real = pool.connect;
  const statements = [];
  pool.connect = async () => ({
    query: async (sql, params) => { statements.push({ sql: String(sql), params }); return { rows: [{ acquired: true, two_factor_enabled: false, password_hash: null, otp_locked_until: null }], rowCount: 1 }; },
    release() {},
  });
  try {
    const outcome = await require('../db/users').withSecurityAttempt(7, async () => 'success');
    assert.strictEqual(outcome, 'success');
  } finally { pool.connect = real; }
  const sqls = statements.map((s) => s.sql);
  assert.ok(sqls.some((q) => /pg_try_advisory_xact_lock/.test(q)), 'takes an advisory transaction lock without waiting');
  assert.ok(!sqls.some((q) => /FOR (NO KEY )?UPDATE/i.test(q)), 'never row-locks users');
  const lockAt = sqls.findIndex((q) => /pg_try_advisory_xact_lock/.test(q));
  const readAt = sqls.findIndex((q) => /FROM users[\s\S]*WHERE (users\.)?id = \$1/.test(q));
  assert.ok(lockAt >= 0 && lockAt < readAt, 'lock is taken before the account is read');
  assert.deepStrictEqual(statements[lockAt].params, [7]);
});

test('withSecurityAttempt refuses a second attempt on the same account instead of queueing it', async () => {
  const pool = require('../db/pool');
  const real = pool.connect;
  const statements = [];
  let released = false;
  pool.connect = async () => ({
    query: async (sql) => { statements.push(String(sql)); return { rows: [{ acquired: false }], rowCount: 1 }; },
    release() { released = true; },
  });
  let verified = false;
  try {
    const outcome = await require('../db/users').withSecurityAttempt(7, async () => { verified = true; return 'success'; });
    assert.strictEqual(outcome, 'busy');
  } finally { pool.connect = real; }
  assert.strictEqual(verified, false, 'the credential is never checked');
  assert.ok(!statements.some((q) => /FROM users WHERE id/.test(q)), 'the account is not read');
  assert.ok(!statements.some((q) => /otp_attempts/.test(q)), 'the attempt is not counted');
  assert.ok(statements.includes('ROLLBACK') && released, 'the connection is returned at once');
});

// ─── From the iPhone app: no session between requests ───────────────────────
const inApp = { app: true };

test('app: the emailed code turns two-step on, and every iPhone is signed out', async () => {
  const users = fakeUsers();
  const { router, sent } = build(users);
  await withServer(router, 7, async ({ post }) => {
    assert.strictEqual((await post('/start', { purpose: 'enable' })).status, 200);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual((await (await post('/confirm', { code: '123456' })).json()).code, 'no_pending', 'the app must say what it is confirming');
    const wrong = await post('/confirm', { code: '000000', purpose: 'enable' });
    assert.strictEqual((await wrong.json()).code, 'wrong_code');
    assert.strictEqual(users.state.two_factor_enabled, false);
    const r = await post('/confirm', { code: '123456', purpose: 'enable' });
    assert.deepStrictEqual(await r.json(), { ok: true, enabled: true });
    assert.deepStrictEqual(router.iphonesOut, [7]);
  }, inApp);
});

test('app: a code emailed for something else changes nothing', async () => {
  const users = fakeUsers({ twoFactor: true, passwordHash: null, provider: 'google' });
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    for (const purpose of ['login', 'verify', 'settings', 'app_enable']) {
      Object.assign(users.state, { otp: '123456', otpExp: Date.now() + 60000, otpPurpose: purpose, attempts: 0 });
      assert.strictEqual((await (await post('/confirm', { code: '123456', purpose: 'disable' })).json()).code, 'wrong_code', purpose);
    }
    assert.strictEqual(users.state.two_factor_enabled, true);
    users.state.attempts = 0;
    await post('/start', { purpose: 'disable' });
    assert.deepStrictEqual(await (await post('/confirm', { code: '123456', purpose: 'disable' })).json(), { ok: true, enabled: false });
  }, inApp);
});

test('app: a member with a password needs it to turn two-step off', async () => {
  const users = fakeUsers({ twoFactor: true });
  const { router, sent } = build(users);
  await withServer(router, 7, async ({ post }) => {
    assert.strictEqual((await (await post('/start', { purpose: 'disable' })).json()).code, 'password_required');
    assert.strictEqual(sent.length, 0);
    assert.strictEqual((await (await post('/disable', { password: 'nope' })).json()).code, 'wrong_password');
    assert.strictEqual(users.state.two_factor_enabled, true);
    assert.deepStrictEqual(await (await post('/disable', { password: 'pw' })).json(), { ok: true, enabled: false });
    assert.deepStrictEqual(router.iphonesOut, [7]);
  }, inApp);
});

test('app: five wrong codes lock it, the right one included', async () => {
  const users = fakeUsers();
  const { router } = build(users);
  await withServer(router, 7, async ({ post }) => {
    await post('/start', { purpose: 'enable' });
    for (let i = 0; i < 5; i += 1) await post('/confirm', { code: '000000', purpose: 'enable' });
    assert.strictEqual((await post('/confirm', { code: '123456', purpose: 'enable' })).status, 429);
    assert.strictEqual(users.state.two_factor_enabled, false);
  }, inApp);
});

(async () => {
  console.log('\naccount security (2FA)');
  for (const { name, fn } of queue) {
    try { await fn(); console.log(`  ✓ ${name}`); passed++; }
    catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();

test('2FA disable: a reset that lands after the password check wins and 2FA stays on', async () => {
  const users = fakeUsers({ twoFactor: true });
  users.state.resetDuringChange = true;
  const { router } = build(users);
  let r;
  await withServer(router, 7, async ({ post }) => {
    const res = await post('/disable', { password: 'pw' });
    r = { status: res.status, json: await res.json() };
  });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.json.code, 'credentials_changed');
  assert.strictEqual(users.state.two_factor_enabled, true, 'two-factor stays on');
  assert.deepStrictEqual(router.swept, [], 'nothing else is signed out');
});
