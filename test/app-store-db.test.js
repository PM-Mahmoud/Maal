'use strict';

// Opt-in PostgreSQL contract test for db/app-store.js. It runs the real SQL,
// so it needs a local *_test database; CI provides one. It works in its own
// schema with a stand-in `users` table and drops the schema after.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Pool } = require('pg');

test('iPhone app purchases in PostgreSQL', {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL to a local *_test database',
}, async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'),
    'DATABASE_URL must target a local *_test database');
  const SCHEMA = 'app_store_contract';
  const admin = new Pool({ connectionString: url.toString() });
  await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await admin.query(`CREATE SCHEMA ${SCHEMA}`);
  const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${SCHEMA} -c statement_timeout=5000` });
  global.__maalPool = pool;
  const db = require('../db/app-store');
  const DAY = 86400000;
  const at = (days) => new Date(Date.UTC(2027, 0, 1) + days * DAY);
  const row = (over = {}) => ({
    originalTransactionId: '100', transactionId: '100', environment: 'Production', productId: 'com.hellomaal.app.membership.month',
    priceCents: 1499, currency: 'aud', startedAt: at(0), purchasedAt: at(0), expiresAt: at(30), graceUntil: null, revokedAt: null,
    renewalKnown: false, autoRenews: null, renewsProductId: null, inBillingRetry: null, signedAt: at(0), ...over,
  });
  const one = async (userId) => (await db.listForUser(userId))[0];

  try {
    await pool.query("CREATE TABLE users (id SERIAL PRIMARY KEY, plan TEXT DEFAULT 'free')");
    await pool.query("INSERT INTO users (plan) VALUES ('member'), ('member'), ('free')");
    const migration = require('../migrations/1768100000000_app_store_memberships');
    await migration.up(pool);
    await migration.up(pool); // safe to run twice

    // One id per member, the same every time, even when asked for at once.
    const tokens = await Promise.all(Array.from({ length: 5 }, () => db.accountToken(1)));
    assert.equal(new Set(tokens).size, 1);
    assert.notEqual(await db.accountToken(2), tokens[0]);
    assert.equal(await db.userForToken(tokens[0]), 1);
    assert.equal(await db.userForToken(tokens[0].toUpperCase()), 1);
    for (const bad of ["' OR 1=1 --", '', null, undefined, '11111111-1111-4111-8111-111111111111']) assert.equal(await db.userForToken(bad), null);

    assert.equal(await db.save(1, row()), true);
    assert.equal(await db.save(1, row({ renewalKnown: true, autoRenews: false, graceUntil: at(35), signedAt: at(1) })), true);
    // The app's copy has no renewal details, so they stay.
    assert.equal(await db.save(1, row({ signedAt: at(2) })), true);
    let r = await one(1);
    assert.deepEqual([r.autoRenews, +r.graceUntil, r.priceCents, r.userId], [false, +at(35), 1499, 1]);
    // Older, and somebody else's: nothing changes.
    assert.equal(await db.save(1, row({ signedAt: at(1), revokedAt: at(1) })), false);
    assert.equal(await db.save(2, row({ signedAt: at(9) })), false);
    assert.equal((await one(1)).revokedAt, null);
    assert.equal((await db.find('100')).userId, 1);
    // A renewal starts clean. One for an earlier period no longer counts, however late it is signed.
    assert.equal(await db.save(1, row({ transactionId: '101', purchasedAt: at(30), expiresAt: at(60), signedAt: at(30) })), true);
    r = await one(1);
    assert.deepEqual([r.autoRenews, r.graceUntil, r.transactionId], [null, null, '101']);
    assert.equal(await db.save(1, row({ signedAt: at(50) })), false);
    // A newer purchase with the same Apple Account, made by another member, is theirs.
    assert.equal(await db.save(2, row({ transactionId: '102', purchasedAt: at(61), expiresAt: at(91), signedAt: at(61) })), true);
    assert.equal((await db.find('100')).userId, 2);
    assert.deepEqual(await db.listForUser(1), []);

    // Ended before the cut-off, and still a member. Any later one keeps them out of the list.
    assert.deepEqual(await db.lapsedMembers(at(91)), []);
    assert.deepEqual(await db.lapsedMembers(at(92)), [2]);
    await db.save(2, row({ originalTransactionId: '200', transactionId: '200', purchasedAt: at(80), expiresAt: at(110) }));
    assert.deepEqual(await db.lapsedMembers(at(92)), []);
    await db.save(3, row({ originalTransactionId: '300', transactionId: '300' }));
    assert.deepEqual(await db.lapsedMembers(at(111)), [2]); // 3 is on free already

    await assert.rejects(db.save(1, row({ originalTransactionId: '400', environment: 'Xcode' })));

    // The plan follows the purchases. Real clock here, because the SQL uses NOW().
    const soon = (days) => new Date(Date.now() + days * DAY);
    const planOf = async (id) => (await pool.query('SELECT plan FROM users WHERE id = $1', [id])).rows[0].plan;
    const live = { originalTransactionId: '500', transactionId: '500', purchasedAt: soon(-1), signedAt: soon(-1), expiresAt: soon(29) };
    await pool.query("UPDATE users SET plan = 'free' WHERE id = 1");
    await pool.query('DELETE FROM app_store_subscriptions WHERE user_id = 3');
    assert.equal(await db.settlePlan(1), 'ended');
    await db.save(1, row(live));
    assert.deepEqual(await db.unpaidWithPurchase(), [1]);
    assert.equal(await db.settlePlan(1), 'active');
    assert.equal(await planOf(1), 'member');
    assert.equal(await db.settlePlan(1, { ended: ['member'] }), 'active'); // still paid through Apple
    assert.equal(await planOf(1), 'member');
    assert.equal(await db.settlePlan(1, { ended: ['member'], except: '500' }), 'ended');
    assert.equal(await planOf(1), 'free');
    assert.equal(await db.settlePlan(999), 'gone');
    await pool.query("UPDATE users SET plan = 'pro' WHERE id = 1");
    await db.settlePlan(1, { ended: ['member'] });
    assert.equal(await planOf(1), 'pro');
    // In the grace period, then not.
    await db.save(1, row({ ...live, transactionId: '501', purchasedAt: soon(-0.5), expiresAt: soon(-0.1), graceUntil: soon(3), renewalKnown: true }));
    assert.equal(await db.settlePlan(1), 'active');

    // A purchase saved while an ending is being settled: whichever finishes last, the member keeps what they paid for.
    for (let i = 0; i < 25; i++) {
      await pool.query("UPDATE users SET plan = 'member' WHERE id = 3");
      await pool.query('DELETE FROM app_store_subscriptions WHERE user_id = 3');
      await Promise.all([
        db.settlePlan(3, { ended: ['member'] }),
        db.save(3, row({ ...live, originalTransactionId: '600', transactionId: '600' })).then(() => db.settlePlan(3)),
      ]);
      assert.equal(await planOf(3), 'member');
    }
    // Everything goes with the account.
    await pool.query('DELETE FROM users WHERE id = 2');
    assert.equal(await db.find('100'), null);
    assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM app_store_accounts WHERE user_id = 2')).rows[0].n), 0);
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  }
});
