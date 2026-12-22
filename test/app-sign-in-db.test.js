'use strict';

// Opt-in PostgreSQL contract test for db/app-sign-in.js. It runs the real SQL,
// so it needs a local *_test database; CI provides one. It works in its own
// schema with a stand-in `users` table and drops the schema after.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Pool } = require('pg');

test('iPhone app log-ins in PostgreSQL', {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL to a local *_test database',
}, async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'),
    'DATABASE_URL must target a local *_test database');
  const SCHEMA = 'app_sign_in_contract';
  const admin = new Pool({ connectionString: url.toString() });
  await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await admin.query(`CREATE SCHEMA ${SCHEMA}`);
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${SCHEMA} -c statement_timeout=5000` });
  global.__maalPool = pool;
  const db = require('../db/app-sign-in');
  const count = async (table) => Number((await pool.query(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0].n);
  let n = 0;
  const issue = (userId, over = {}) => db.issueCode({ userId, codeHash: 'code', challenge: 'c', credentialVersion: 0, sessionId: `browser-${userId}`, ...over });
  const redeem = (over = {}) => db.redeemCode({ codeHash: 'code', challenge: 'c', keyHash: `key${n += 1}`, deviceName: 'iPhone', ...over });

  try {
    await pool.query("CREATE TABLE users (id SERIAL PRIMARY KEY, email TEXT, name TEXT, provider TEXT, email_verified BOOLEAN, two_factor_enabled BOOLEAN DEFAULT false)");
    await pool.query('CREATE TABLE session (sid VARCHAR PRIMARY KEY, sess JSON NOT NULL, expire TIMESTAMP(6) NOT NULL)');
    await pool.query(`INSERT INTO session VALUES ('browser-1', '{"userId":1}', NOW() + INTERVAL '1 day'), ('browser-2', '{"userId":2}', NOW() + INTERVAL '1 day')`);
    await pool.query("INSERT INTO users (email, name, provider, email_verified) VALUES ('one@example.com', 'One', 'credentials', true), ('two@example.com', 'Two', 'google', true)");
    await require('../migrations/1765600000000_credential_versions').up(pool);
    const migration = require('../migrations/1767500000000_app_sign_in');
    await migration.up(pool);
    await migration.up(pool); // safe to run twice

    // Ten swaps of one code at once: exactly one wins.
    await issue(1);
    const race = await Promise.all(Array.from({ length: 10 }, () => redeem()));
    assert.equal(race.filter(Boolean).length, 1);
    assert.equal(race.find(Boolean).userId, 1);

    // Wrong verifier burns the code; an expired code is refused; a new code replaces the old.
    await issue(1);
    assert.equal(await redeem({ challenge: 'stolen' }), null);
    assert.equal(await redeem(), null);
    await issue(1);
    await pool.query("UPDATE app_sign_in_codes SET expires_at = NOW() - INTERVAL '1 second'");
    assert.equal(await redeem(), null);
    await issue(1, { codeHash: 'old' });
    await issue(1, { codeHash: 'new' });
    assert.equal(await count('app_sign_in_codes'), 1);
    assert.equal(await redeem({ codeHash: 'old' }), null);

    // The code lasts one minute.
    const { rows: [ttl] } = await pool.query('SELECT EXTRACT(EPOCH FROM expires_at - NOW()) AS s FROM app_sign_in_codes');
    assert.ok(Number(ttl.s) > 50 && Number(ttl.s) <= 60);

    // The key finds its own member only.
    await issue(2);
    const two = await redeem({ keyHash: 'key-two' });
    assert.deepEqual(await db.findByKey('key-two'), {
      id: two.id, userId: 2, credentialVersion: 0, email: 'two@example.com', name: 'Two', provider: 'google', emailVerified: true,
    });
    assert.equal(await db.findByKey('nope'), null);
    assert.equal(await db.remove(1, two.id), false, 'another member cannot sign it out');
    assert.equal((await db.listForUser(1)).some((r) => String(r.id) === two.id), false);

    // Used in the last 30 days: still in, and the last-used time moves. Longer: out.
    await pool.query("UPDATE app_sign_ins SET last_used_at = NOW() - INTERVAL '29 days' WHERE key_hash = 'key-two'");
    assert.ok(await db.findByKey('key-two'));
    const { rows: [used] } = await pool.query("SELECT last_used_at > NOW() - INTERVAL '1 minute' AS fresh FROM app_sign_ins WHERE key_hash = 'key-two'");
    assert.equal(used.fresh, true);
    await pool.query("UPDATE app_sign_ins SET last_used_at = NOW() - INTERVAL '31 days' WHERE key_hash = 'key-two'");
    assert.equal(await db.findByKey('key-two'), null);
    assert.equal((await db.listForUser(2)).length, 0);

    // A password change ends keys and codes issued before it.
    await issue(2);
    await redeem({ keyHash: 'before-change' });
    await issue(2);
    await pool.query('INSERT INTO credential_versions (user_id, version) VALUES (2, 1)');
    assert.equal(await db.findByKey('before-change'), null);
    assert.equal(await redeem(), null);
    await issue(2, { credentialVersion: 1 });
    assert.ok(await redeem({ keyHash: 'after-change' }));
    assert.ok(await db.findByKey('after-change'));

    // A two-step change ends them as well, even if the clean-up after it fails.
    await issue(2, { credentialVersion: 1 });
    await pool.query('UPDATE users SET two_factor_enabled = true WHERE id = 2');
    assert.equal(await db.findByKey('after-change'), null);
    assert.equal((await db.listForUser(2)).length, 0);
    assert.equal(await redeem(), null);
    await issue(2, { credentialVersion: 1 });
    assert.ok(await redeem({ keyHash: 'after-change-2' }));

    // No code without a live browser session of the same member.
    assert.equal(await issue(1, { sessionId: 'gone' }), false);
    assert.equal(await issue(1, { sessionId: 'browser-2' }), false);

    // A code being issued while the change is sweeping: the sweep waits for the
    // session row issueCode holds, so it finds the code and removes it. Holding
    // the member's code row in another connection stalls issueCode part-way.
    await issue(1);
    let swept = false;
    let issuing;
    let sweep;
    const busy = await pool.connect();
    try {
      await busy.query('BEGIN');
      await busy.query('SELECT 1 FROM app_sign_in_codes WHERE user_id = 1 FOR UPDATE');
      issuing = issue(1);
      await new Promise((r) => setTimeout(r, 150));
      sweep = require('../db/sessions').destroyUserSessions(1).then(() => { swept = true; return db.removeAll(1); });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(swept, false, 'the sweep waits');
      await busy.query('COMMIT');
    } finally {
      busy.release(true);
    }
    assert.equal(await issuing, true);
    await sweep;
    assert.equal(await redeem(), null);
    assert.equal(await issue(1), false, 'the browser was signed out');
    await pool.query(`INSERT INTO session VALUES ('browser-1', '{"userId":1}', NOW() + INTERVAL '1 day')`);

    // At most ten iPhones; the longest unused is signed out first.
    await db.removeAll(1);
    for (let i = 0; i < 12; i += 1) {
      await issue(1);
      await redeem({ keyHash: `cap${i}` });
      await pool.query("UPDATE app_sign_ins SET last_used_at = NOW() - make_interval(mins => $1) WHERE key_hash = $2", [60 - i, `cap${i}`]);
    }
    assert.equal((await db.listForUser(1)).length, db.MAX_DEVICES);
    assert.equal(await db.findByKey('cap0'), null);
    assert.ok(await db.findByKey('cap11'));

    // Sign out everywhere, and account deletion takes everything with it.
    assert.equal(await db.removeAll(1), db.MAX_DEVICES);
    assert.equal(await db.findByKey('cap11'), null);
    assert.ok(await db.findByKey('after-change-2'), 'the other member is untouched');
    await issue(2, { credentialVersion: 1 });
    await pool.query('DELETE FROM users WHERE id = 2');
    assert.equal(await count('app_sign_ins') + await count('app_sign_in_codes'), 0);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  }
});
