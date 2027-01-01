'use strict';

const assert = require('node:assert/strict');
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('Account security PostgreSQL contract skipped: set DATABASE_URL to a local *_test database');
    return;
  }
  const url = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !url.pathname.endsWith('_test') || url.search) {
    throw new Error('Refusing to run outside a local *_test database without URL overrides');
  }
  const schema = 'account_security_contract';
  const admin = new Pool({ connectionString: url.toString() });
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${schema} -c statement_timeout=5000`, application_name: schema });
  global.__maalPool = pool;
  const users = require('../db/users');
  await admin.query(`CREATE SCHEMA ${schema}`);
  try {
    await pool.query(`CREATE TABLE users (
      id BIGINT PRIMARY KEY, two_factor_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      password_hash TEXT, otp_code TEXT, otp_expires_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
      reset_token TEXT, reset_token_exp TIMESTAMPTZ
    )`);
    await require('../migrations/1750830000000_otp_brute_force').up(pool);
    // Apply the OTP migrations in this schema; CI migrates public separately.
    await require('../migrations/1765000000000_user_otp_codes').up(pool);
    await require('../migrations/1766100000000_otp_pending_password').up(pool);
    await require('../migrations/1766200000000_otp_code_purpose').up(pool);
    await require('../migrations/1766300000000_otp_pending_binding').up(pool);
    await require('../migrations/1765600000000_credential_versions').up(pool);
    await pool.query("INSERT INTO users (id, password_hash, otp_attempts) VALUES (1, 'fixture', 4), (2, 'fixture', 4)");
    await users.setOtp(1, '123456', new Date(Date.now() + 60000), { purpose: 'settings' });

    // Pause the admitted fifth check while another credential check is queued
    // on the same account, and verify a separate account can still proceed.
    let started;
    const entered = new Promise((resolve) => { started = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const fifth = users.withSecurityAttempt(1, async (_user, locked, tx) => {
      started();
      assert.equal(locked, false);
      await gate;
      assert.equal(await tx.consumeOtp('000000'), false);
      return 'wrong';
    });
    await Promise.race([entered, fifth]);
    // A second attempt on the same account is refused at once rather than
    // queued, so it never holds a pool connection while it waits.
    let passwordCompared = false;
    try {
      assert.equal(await users.withSecurityAttempt(1, async () => {
        passwordCompared = true;
        return 'success';
      }), 'busy');
      assert.equal(await users.withSecurityAttempt(2, async (_user, locked, tx) => {
        assert.equal(locked, false);
        await tx.setTwoFactor(false);
        return 'success';
      }), 'success', 'another account can still proceed');
    } finally {
      release();
    }
    assert.equal(await fifth, 'newly_locked');
    assert.equal(passwordCompared, false);
    assert.equal(await users.withSecurityAttempt(1, async (_user, locked) => (locked ? 'locked' : 'success')), 'locked',
      'the next attempt sees the lockout the fifth committed');
    const { rows } = await pool.query('SELECT * FROM users ORDER BY id');
    assert.equal(rows[0].two_factor_enabled, true);
    assert.equal(rows[0].otp_attempts, 5);
    assert.ok(rows[0].otp_locked_until > new Date());
    assert.equal(rows[1].two_factor_enabled, false);
    assert.equal(rows[1].otp_attempts, 0);

    // An interrupted mutation rolls back code consumption and the setting.
    await pool.query('UPDATE users SET otp_locked_until = NULL WHERE id = 1');
    await assert.rejects(users.withSecurityAttempt(1, async (_user, _locked, tx) => {
      assert.equal(await tx.consumeOtp('123456'), true);
      await tx.setTwoFactor(false);
      throw new Error('fixture rollback');
    }), /fixture rollback/);
    assert.equal((await pool.query('SELECT two_factor_enabled FROM users WHERE id = 1')).rows[0].two_factor_enabled, true);
    assert.equal((await users.getOtpLockStatus(1)).otp_attempts, 5);
    assert.equal(await users.withSecurityAttempt(1, async (_user, _locked, tx) => {
      assert.equal(await tx.consumeOtp('123456'), true);
      await tx.setTwoFactor(false);
      return 'success';
    }), 'success');
    assert.equal((await pool.query('SELECT 1 FROM user_otp_codes WHERE user_id = 1')).rowCount, 0);
    // A password change under the account lock advances the credential
    // version in the same transaction, and a rollback undoes both.
    const change = (hash, fail) => {
      let version = null;
      return users.withSecurityAttempt(2, async (_user, _locked, tx) => {
        version = await tx.setPasswordHash(hash);
        if (fail) throw new Error('fixture rollback');
        return 'success';
      }).then((outcome) => ({ outcome, version }));
    };
    assert.deepEqual(await change('hash-a'), { outcome: 'success', version: 1 });
    assert.deepEqual(await change('hash-b'), { outcome: 'success', version: 2 });
    await assert.rejects(change('hash-c', true), /fixture rollback/);
    const { rows: [after] } = await pool.query(
      'SELECT u.password_hash, c.version FROM users u JOIN credential_versions c ON c.user_id = u.id WHERE u.id = 2'
    );
    assert.deepEqual(after, { password_hash: 'hash-b', version: 2 });

    // A reset that commits after the password check but before the write wins:
    // the conditional write returns null and leaves the reset's hash in place.
    const raced = await users.withSecurityAttempt(2, async (_user, _locked, tx) => {
      await admin.query(`UPDATE ${schema}.users SET password_hash = 'hash-reset' WHERE id = 2`);
      await admin.query(`UPDATE ${schema}.credential_versions SET version = version + 1 WHERE user_id = 2`);
      return (await tx.setPasswordHash('hash-stale')) == null ? 'credentials_changed' : 'success';
    });
    assert.equal(raced, 'credentials_changed');
    const { rows: [afterRace] } = await pool.query(
      'SELECT u.password_hash, c.version FROM users u JOIN credential_versions c ON c.user_id = u.id WHERE u.id = 2'
    );
    assert.deepEqual(afterRace, { password_hash: 'hash-reset', version: 3 });

    // Turning two-factor off is refused the same way when a reset lands
    // between the password check and the write.
    await admin.query(`UPDATE ${schema}.users SET two_factor_enabled = TRUE WHERE id = 2`);
    const stale2fa = await users.withSecurityAttempt(2, async (_user, _locked, tx) => {
      await admin.query(`UPDATE ${schema}.credential_versions SET version = version + 1 WHERE user_id = 2`);
      return (await tx.setTwoFactor(false)) ? 'success' : 'credentials_changed';
    });
    assert.equal(stale2fa, 'credentials_changed');
    assert.equal((await pool.query('SELECT two_factor_enabled FROM users WHERE id = 2')).rows[0].two_factor_enabled, true);
    // With no intervening reset the write goes through at the current version,
    // and an account with no version row yet (version 0) works too.
    assert.equal(await users.withSecurityAttempt(2, async (_user, _locked, tx) => ((await tx.setTwoFactor(false)) ? 'success' : 'credentials_changed')), 'success');
    assert.equal((await pool.query('SELECT two_factor_enabled FROM users WHERE id = 2')).rows[0].two_factor_enabled, false);
    assert.equal((await pool.query('SELECT version FROM credential_versions WHERE user_id = 2')).rows[0].version, 4, 'the check does not advance the version');

    // A code only counts for what it was issued for, when that is asked.
    const tryCode = (opts) => users.withSecurityAttempt(2, async (_user, _locked, tx) => ((await tx.consumeOtp('123456', opts)) ? 'success' : 'wrong'));
    await users.setOtp(2, '123456', new Date(Date.now() + 60000), { purpose: 'login' });
    assert.equal(await tryCode({ purpose: 'app_disable' }), 'wrong');
    assert.equal(await tryCode(), 'success', 'the website asks for no purpose');
    await users.setOtp(2, '123456', new Date(Date.now() + 60000), { purpose: 'app_disable' });
    assert.equal(await tryCode({ purpose: 'app_disable' }), 'success');
    assert.equal(await tryCode({ purpose: 'app_disable' }), 'wrong', 'and only once');
    await users.setOtp(2, '654321', new Date(Date.now() + 60000), { purpose: 'app_disable' });
    await users.setOtp(2, '123456', new Date(Date.now() + 60000), { purpose: 'verify', resend: true });
    assert.equal(await tryCode({ purpose: 'app_disable' }), 'wrong', 'a log-in code sent again meanwhile is not enough');
    assert.equal(await tryCode(), 'success', 'but it still logs in');
    console.log('✓ Account security PostgreSQL contract passed');
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
