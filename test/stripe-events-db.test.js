'use strict';

// Opt-in PostgreSQL contract test for db/stripe-events.js (HEL-243). It runs
// the real claim SQL, so it needs a local *_test database; CI provides one.
// Only the stripe_webhook_events table is created and written.
const assert = require('assert');
const { Pool } = require('pg');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('↷ Stripe event store PostgreSQL contract skipped: set DATABASE_URL to a local *_test database');
    return;
  }
  let url;
  try { url = new URL(process.env.DATABASE_URL); } catch {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }
  if (!new Set(['localhost', '127.0.0.1', '::1']).has(url.hostname) || !url.pathname.endsWith('_test')) {
    throw new Error('Refusing to run: DATABASE_URL must target a local database ending in _test');
  }

  const pool = new Pool({ connectionString: url.toString() });
  global.__maalPool = pool; // db/pool.js reuses this
  const events = require('../db/stripe-events');
  const migration = require('../migrations/1765300000000_stripe_webhook_events');
  const row = async (id) => (await pool.query('SELECT * FROM stripe_webhook_events WHERE event_id = $1', [id])).rows[0];

  try {
    await migration.up(pool);
    await migration.up(pool); // safe to run twice
    await pool.query("DELETE FROM stripe_webhook_events WHERE event_id LIKE 'evt_contract_%'");

    // First delivery claims; a second while it is in flight does not.
    assert.strictEqual(await events.claimEvent('evt_contract_1', 'invoice.paid'), 'claimed');
    assert.strictEqual(await events.claimEvent('evt_contract_1', 'invoice.paid'), 'in_progress');
    assert.strictEqual((await row('evt_contract_1')).attempts, 1);

    // Once processed, every later delivery is a duplicate.
    await events.markProcessed('evt_contract_1');
    assert.strictEqual(await events.claimEvent('evt_contract_1', 'invoice.paid'), 'duplicate');
    assert.strictEqual(await events.claimEvent('evt_contract_1', 'invoice.paid'), 'duplicate');

    // A failed handler releases the claim, so the retry claims it again.
    assert.strictEqual(await events.claimEvent('evt_contract_2', 'invoice.paid'), 'claimed');
    await events.releaseEvent('evt_contract_2');
    assert.strictEqual(await events.claimEvent('evt_contract_2', 'invoice.paid'), 'claimed');
    assert.strictEqual((await row('evt_contract_2')).attempts, 2);
    assert.strictEqual(await events.claimEvent('evt_contract_2', 'invoice.paid'), 'in_progress');

    // A claim abandoned by a crash can be taken over once it is stale, not before.
    assert.strictEqual(await events.claimEvent('evt_contract_3', 'invoice.paid'), 'claimed');
    await pool.query("UPDATE stripe_webhook_events SET claimed_at = NOW() - INTERVAL '4 minutes' WHERE event_id = 'evt_contract_3'");
    assert.strictEqual(await events.claimEvent('evt_contract_3', 'invoice.paid'), 'in_progress');
    await pool.query("UPDATE stripe_webhook_events SET claimed_at = NOW() - INTERVAL '6 minutes' WHERE event_id = 'evt_contract_3'");
    assert.strictEqual(await events.claimEvent('evt_contract_3', 'invoice.paid'), 'claimed');

    // Releasing never reopens an event that has been processed.
    await events.markProcessed('evt_contract_3');
    await events.releaseEvent('evt_contract_3');
    assert.strictEqual(await events.claimEvent('evt_contract_3', 'invoice.paid'), 'duplicate');

    // Twenty deliveries of one new event at the same moment: exactly one claims it.
    const results = await Promise.all(Array.from({ length: 20 }, () => events.claimEvent('evt_contract_race', 'invoice.paid')));
    assert.strictEqual(results.filter((r) => r === 'claimed').length, 1);
    assert.strictEqual(results.filter((r) => r === 'in_progress').length, 19);

    // A missing or oversized type is stored safely.
    assert.strictEqual(await events.claimEvent('evt_contract_4', undefined), 'claimed');
    assert.strictEqual((await row('evt_contract_4')).event_type, 'unknown');
    assert.strictEqual(await events.claimEvent('evt_contract_5', 'x'.repeat(500)), 'claimed');
    assert.strictEqual((await row('evt_contract_5')).event_type.length, 100);

    console.log('✓ Stripe event store PostgreSQL contract passed');
  } finally {
    await pool.query("DELETE FROM stripe_webhook_events WHERE event_id LIKE 'evt_contract_%'").catch(() => {});
    await pool.end();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
