'use strict';

// Opt-in PostgreSQL contract test for db/security-events.js (HEL-284). It runs
// the real SQL, so it needs a local *_test database; CI provides one. It works
// in its own schema with a stand-in `users` table and drops the schema after.
const assert = require('assert');
const { Pool } = require('pg');

const SCHEMA = 'security_events_contract';

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Security event log PostgreSQL contract skipped: set DATABASE_URL to a local *_test database');
    return;
  }
  let url;
  try { url = new URL(process.env.DATABASE_URL); } catch {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }

  const admin = new Pool({ connectionString: url.toString() });
  await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await admin.query(`CREATE SCHEMA ${SCHEMA}`);
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${SCHEMA}` });
  global.__maalPool = pool; // db/pool.js reuses this
  const db = require('../db/security-events');
  const migration = require('../migrations/1765400000000_security_events');
  const count = async (where = 'TRUE') => Number((await pool.query(`SELECT COUNT(*) AS n FROM security_events WHERE ${where}`)).rows[0].n);

  try {
    await pool.query('CREATE TABLE users (id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL UNIQUE)');
    await pool.query("INSERT INTO users (id, email) VALUES (1, 'one@example.com'), (2, 'two@example.com')");
    await migration.up(pool);
    await migration.up(pool); // safe to run twice
    const actorMigration = require('../migrations/1767200000000_security_events_actor');
    await actorMigration.up(pool);
    await actorMigration.up(pool);

    // A known user, and a failed sign-in that knows only the email typed.
    await db.insertEvent({ userId: 1, type: 'sign_in', outcome: 'success', method: 'password', ipHash: 'h1', network: '203.0.113.x', device: 'Chrome on macOS' });
    assert.strictEqual(await db.insertEvent({ email: 'ONE@example.com', type: 'sign_in_failed', outcome: 'failure', method: 'password' }), 1);
    assert.strictEqual(await db.insertEvent({ email: 'nobody@example.com', type: 'sign_in_failed', outcome: 'failure' }), 0, 'unknown email writes nothing');
    await db.insertEvent({ userId: 2, type: 'sign_in', outcome: 'success', method: 'google' });
    await db.insertEvent({ userId: null, type: 'admin_sign_in', outcome: 'success', actor: 'admin@example.com' });
    assert.strictEqual((await db.listAdminEvents())[0].actor, 'admin@example.com');
    assert.strictEqual(await count(), 4);

    // Each member sees only their own rows, newest first, without the IP hash.
    const mine = await db.listForUser(1);
    assert.deepStrictEqual(mine.map((r) => r.event_type), ['sign_in_failed', 'sign_in']);
    assert.ok(mine.every((r) => !('ip_hash' in r) && !('user_id' in r)));
    assert.deepStrictEqual((await db.listForUser(2)).map((r) => r.method), ['google']);
    assert.deepStrictEqual(await db.listForUser(3), []);
    assert.strictEqual((await db.listForUser(1, 1)).length, 1);

    // The outcome column rejects anything else.
    await assert.rejects(() => db.insertEvent({ userId: 1, type: 'sign_in', outcome: 'maybe' }), /check constraint|violates/);

    // Retention removes only that user's expired rows; admin rows have their own sweep.
    await pool.query(`UPDATE security_events SET created_at = NOW() - make_interval(days => ${db.RETENTION_DAYS + 1}) WHERE event_type = 'sign_in'`);
    await pool.query(`INSERT INTO security_events (event_type, created_at) VALUES ('admin_sign_in', NOW() - make_interval(days => ${db.RETENTION_DAYS + 1}))`);
    assert.strictEqual(await db.purgeExpiredForUser(1), 1);
    assert.strictEqual(await count('user_id = 1'), 1);
    assert.strictEqual(await count('user_id = 2'), 1, "another user's expired row is untouched");
    assert.strictEqual(await db.purgeExpiredAdminEvents(), 1);
    assert.strictEqual(await count('user_id IS NULL'), 1);

    // Deleting the account removes its events.
    await pool.query('DELETE FROM users WHERE id = 1');
    assert.strictEqual(await count('user_id = 1'), 0);
    assert.strictEqual(await count(), 2);

    console.log('✓ Security event log PostgreSQL contract passed');
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
