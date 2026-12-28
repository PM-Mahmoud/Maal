'use strict';

// HEL-291: runs db/users.js setOtp/consumeOtp against a real Postgres. Skipped
// unless HEL291_TEST_DATABASE_URL points at a disposable database (it creates
// and drops temporary tables named users and user_otp_codes, so NEVER point it
// at a real one). Example:
//   docker run -d --rm -e POSTGRES_PASSWORD=t -p 55432:5432 postgres:16-alpine
//   HEL291_TEST_DATABASE_URL=<connection string for that container> node --test test/otp-atomic-verify-db.test.js

const url = process.env.HEL291_TEST_DATABASE_URL;
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

if (!url) {
  test('real-database OTP redemption (skipped: set HEL291_TEST_DATABASE_URL)', { skip: true }, () => {});
  return;
}

process.env.DATABASE_URL = url;
process.env.PGSSLMODE = 'disable';
const pool = require('../db/pool');
const users = require('../db/users');
const exp = () => new Date(Date.now() + 60_000);
const mk = async (email, { tf = false, v = false, pw = null } = {}) => (await pool.query(
  `INSERT INTO users(email, name, two_factor_enabled, email_verified, password_hash) VALUES ($1, 'Fixture', $2, $3, $4) RETURNING id`,
  [email, tf, v, pw])).rows[0].id;
const row = async (id) => (await pool.query('SELECT password_hash, email_verified FROM users WHERE id = $1', [id])).rows[0];

before(async () => {
  await pool.query(`
    DROP TABLE IF EXISTS user_otp_codes; DROP TABLE IF EXISTS credential_versions; DROP TABLE IF EXISTS users;
    CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT UNIQUE, name TEXT, password_hash TEXT, provider TEXT,
      provider_id TEXT, email_verified BOOLEAN DEFAULT false, verify_token TEXT, verify_token_exp TIMESTAMPTZ,
      reset_token TEXT, reset_token_exp TIMESTAMPTZ, failed_attempts INT DEFAULT 0, locked_until TIMESTAMPTZ,
      otp_code VARCHAR(6), otp_expires_at TIMESTAMPTZ, two_factor_enabled BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT now());`);
  await require('../migrations/1765000000000_user_otp_codes').up(pool);
  await require('../migrations/1766100000000_otp_pending_password').up(pool);
  await require('../migrations/1766200000000_otp_code_purpose').up(pool);
  await require('../migrations/1766300000000_otp_pending_binding').up(pool);
  await require('../migrations/1765600000000_credential_versions').up(pool);
});

test('20 concurrent redemptions of one code: exactly one succeeds and activates the pending password', async () => {
  const id = await mk('a@example.invalid');
  await users.setOtp(id, '111111', exp(), { pendingPasswordHash: 'HASH-OWNER', pendingBindingHash: 'BIND-OWNER' });
  const results = await Promise.all(Array.from({ length: 20 }, () => users.consumeOtp('a@example.invalid', '111111', { bindingHash: 'BIND-OWNER' })));
  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(await row(id), { password_hash: 'HASH-OWNER', email_verified: true });
});

test('a sign-in code replaces the signup code and discards the unactivated password', async () => {
  const id = await mk('b@example.invalid', { pw: 'legacy-hash' });
  await users.setOtp(id, '222222', exp(), { pendingPasswordHash: 'HASH-ATTACKER' });
  await users.setOtp(id, '333333', exp());
  assert.equal(await users.consumeOtp('b@example.invalid', '222222'), null);
  const redeemed = await users.consumeOtp('b@example.invalid', '333333');
  assert.equal(redeemed.user.email_verified, true);
  assert.deepEqual(await row(id), { password_hash: null, email_verified: true });
});

test('resending the signup code keeps its pending password', async () => {
  const id = await mk('c@example.invalid');
  await users.setOtp(id, '444444', exp(), { pendingPasswordHash: 'HASH-OWNER', pendingBindingHash: 'BIND-OWNER' });
  await users.setOtp(id, '555555', exp(), { keepPending: true });
  assert.equal(await users.consumeOtp('c@example.invalid', '444444'), null);
  await users.consumeOtp('c@example.invalid', '555555', { bindingHash: 'BIND-OWNER' });
  assert.equal((await row(id)).password_hash, 'HASH-OWNER');
});

test('a 2FA account code is burned without a password step and honoured with one', async () => {
  const id = await mk('d@example.invalid', { tf: true, v: true, pw: 'P' });
  await users.setOtp(id, '666666', exp());
  assert.deepEqual(await users.consumeOtp('d@example.invalid', '666666'), { twoFactorBlocked: true });
  assert.equal(await users.consumeOtp('d@example.invalid', '666666'), null);
  await users.setOtp(id, '777777', exp());
  // The password step records the credential version it saw (0 before any change).
  const ok = await users.consumeOtp('d@example.invalid', '777777', { passwordUserId: id, passwordCredentialVersion: 0 });
  assert.equal(String(ok.user.id), String(id));
});

test('a 2FA code is refused when the password changed after the password step', async () => {
  const id = await mk('d2@example.invalid', { tf: true, v: true, pw: 'P' });
  await users.setPasswordHash(id, 'P2');
  await users.setOtp(id, '676767', exp());
  assert.deepEqual(
    await users.consumeOtp('d2@example.invalid', '676767', { passwordUserId: id, passwordCredentialVersion: 0 }),
    { twoFactorBlocked: true },
    'a password step from before the change does not finish sign-in'
  );
  await users.setOtp(id, '686868', exp());
  const ok = await users.consumeOtp('d2@example.invalid', '686868', { passwordUserId: id, passwordCredentialVersion: 1 });
  assert.equal(String(ok.user.id), String(id));
});

test('a settings confirmation is scoped to the signed-in account and changes nothing else', async () => {
  const id = await mk('e@example.invalid', { v: true, pw: 'P' });
  const other = await mk('f@example.invalid', { v: true });
  await users.setOtp(id, '888888', exp());
  assert.equal(await users.consumeOtp('e@example.invalid', '888888', { scopeUserId: other }), null);
  assert.ok((await users.consumeOtp('e@example.invalid', '888888', { scopeUserId: id })).user);
  assert.equal((await row(id)).password_hash, 'P');
});

test('an expired code is not redeemable', async () => {
  const id = await mk('g@example.invalid');
  await users.setOtp(id, '999999', new Date(Date.now() - 1000));
  assert.equal(await users.consumeOtp('g@example.invalid', '999999'), null);
});

const guarded = { pendingPasswordHash: 'HASH-ATTACKER', purpose: 'signup', protectNonSignup: true };

test('signup never replaces a live code unless it is a signup code (login, verify, settings and legacy NULL rows)', async () => {
  for (const [n, purpose] of [['h', 'login'], ['j', 'verify'], ['k', 'settings'], ['l', null]]) {
    const email = `${n}@example.invalid`;
    const id = await mk(email);
    assert.equal(await users.setOtp(id, '121212', exp(), { purpose }), true);
    assert.equal(await users.setOtp(id, '343434', exp(), guarded), false, `${purpose} protected`);
    assert.equal(await users.consumeOtp(email, '343434'), null);
    await users.consumeOtp(email, '121212');
    assert.equal((await row(id)).password_hash, null);
  }
});

test('signup replaces an expired code and a live signup code', async () => {
  const id = await mk('i@example.invalid');
  await users.setOtp(id, '565656', new Date(Date.now() - 1000), { purpose: 'login' });
  assert.equal(await users.setOtp(id, '787878', exp(), guarded), true);
  assert.equal(await users.setOtp(id, '909090', exp(), { ...guarded, pendingPasswordHash: 'HASH-OWNER', pendingBindingHash: 'BIND-OWNER' }), true);
  await users.consumeOtp('i@example.invalid', '909090', { bindingHash: 'BIND-OWNER' });
  assert.equal((await row(id)).password_hash, 'HASH-OWNER');
});

test('resend keeps the existing purpose, never labels signup, and demotes a signup row it does not keep', async () => {
  const purposeOf = async (id) => (await pool.query('SELECT purpose, pending_password_hash AS p FROM user_otp_codes WHERE user_id = $1', [id])).rows[0];
  const id = await mk('m@example.invalid');
  await users.setOtp(id, '111000', exp(), { purpose: 'login' });
  await users.setOtp(id, '111001', exp(), { resend: true, keepPending: true, purpose: 'verify' });
  assert.equal((await purposeOf(id)).purpose, 'login');
  const id2 = await mk('n@example.invalid');
  await users.setOtp(id2, '222000', exp(), guarded);
  await users.setOtp(id2, '222001', exp(), { resend: true, keepPending: true, purpose: 'verify' });
  assert.deepEqual(await purposeOf(id2), { purpose: 'signup', p: 'HASH-ATTACKER' });
  await users.setOtp(id2, '222002', exp(), { resend: true, purpose: 'verify' });
  assert.deepEqual(await purposeOf(id2), { purpose: 'verify', p: null });
  const id3 = await mk('o@example.invalid');
  await users.setOtp(id3, '333000', exp(), { resend: true, purpose: 'verify' });
  assert.equal((await purposeOf(id3)).purpose, 'verify');
});

test.after(async () => { await pool.end(); });

test('a pending password activates only for the matching browser binding', async () => {
  const signup = { pendingPasswordHash: 'HASH-OWNER', pendingBindingHash: 'BIND-OWNER', purpose: 'signup' };
  const cases = [
    ['match', { bindingHash: 'BIND-OWNER' }, 'HASH-OWNER'],
    ['other browser', { bindingHash: 'BIND-OTHER' }, null],
    ['no binding presented', {}, null],
  ];
  for (const [label, opts, expected] of cases) {
    const email = `bind-${label.replace(/\W/g, '')}@example.invalid`;
    const id = await mk(email);
    await users.setOtp(id, '414141', exp(), signup);
    assert.ok((await users.consumeOtp(email, '414141', opts)).user, label);
    assert.deepEqual(await row(id), { password_hash: expected, email_verified: true }, label);
  }
});

test('a row with a pending password but no binding (written before the binding existed) activates nothing', async () => {
  const id = await mk('legacy-bind@example.invalid');
  await users.setOtp(id, '424242', exp(), { pendingPasswordHash: 'HASH-LEGACY', purpose: 'signup' });
  await users.consumeOtp('legacy-bind@example.invalid', '424242', { bindingHash: null });
  assert.deepEqual(await row(id), { password_hash: null, email_verified: true });
});

test('a later signup replaces the binding with its own; a keepPending resend keeps both password and binding', async () => {
  const id = await mk('rebind@example.invalid');
  const guardedSignup = (pw, bind) => ({ pendingPasswordHash: pw, pendingBindingHash: bind, purpose: 'signup', protectNonSignup: true });
  await users.setOtp(id, '434343', exp(), guardedSignup('HASH-OWNER', 'BIND-OWNER'));
  await users.setOtp(id, '444444', exp(), guardedSignup('HASH-STRANGER', 'BIND-STRANGER'));
  await users.setOtp(id, '454545', exp(), { resend: true, keepPending: true, purpose: 'verify' });
  // The owner's browser redeems the latest code: verified, stranger password not activated.
  await users.consumeOtp('rebind@example.invalid', '454545', { bindingHash: 'BIND-OWNER' });
  assert.deepEqual(await row(id), { password_hash: null, email_verified: true });

  const id2 = await mk('rebind2@example.invalid');
  await users.setOtp(id2, '464646', exp(), guardedSignup('HASH-OWNER', 'BIND-OWNER'));
  await users.setOtp(id2, '474747', exp(), { resend: true, keepPending: true, purpose: 'verify' });
  await users.consumeOtp('rebind2@example.invalid', '474747', { bindingHash: 'BIND-OWNER' });
  assert.deepEqual(await row(id2), { password_hash: 'HASH-OWNER', email_verified: true });
});

test('a settings password change only lands at the credential version it verified', async () => {
  const id = await mk('pw1@example.invalid', { v: true, pw: 'OLD' });
  assert.equal(await users.setPasswordHash(id, 'A', { expectedVersion: 0 }), 1);
  assert.equal(await users.setPasswordHash(id, 'B', { expectedVersion: 0 }), null, 'stale version: nothing written');
  assert.equal((await row(id)).password_hash, 'A');
  assert.equal(await users.setPasswordHash(id, 'C', { expectedVersion: 1 }), 2);
  assert.equal((await row(id)).password_hash, 'C');
});

test('a reset that is mid-flight when a settings change starts wins, without a deadlock', async () => {
  const id = await mk('pw2@example.invalid', { v: true, pw: 'OLD' });
  await pool.query("UPDATE users SET reset_token = 'tok', reset_token_exp = NOW() + interval '1 hour' WHERE id = $1", [id]);
  // Hold the reset open in its own transaction, in consumeResetToken's lock order.
  const resetClient = await pool.connect();
  try {
    await resetClient.query('BEGIN');
    await resetClient.query(
      `WITH changed AS (UPDATE users SET password_hash = 'RESET', reset_token = NULL WHERE reset_token = 'tok' RETURNING id)
       INSERT INTO credential_versions (user_id) SELECT id FROM changed
       ON CONFLICT (user_id) DO UPDATE SET version = credential_versions.version + 1`);
    const change = users.setPasswordHash(id, 'SETTINGS', { expectedVersion: 0 });
    await new Promise((r) => setTimeout(r, 200));
    await resetClient.query('COMMIT');
    assert.equal(await change, null, 'the settings change saw the reset and wrote nothing');
  } finally {
    resetClient.release();
  }
  assert.equal((await row(id)).password_hash, 'RESET');
  const { rows: [cv] } = await pool.query('SELECT version FROM credential_versions WHERE user_id = $1', [id]);
  assert.equal(cv.version, 1);
});
