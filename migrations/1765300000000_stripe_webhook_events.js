/**
 * Migration: stripe_webhook_events (HEL-243)
 *
 * One row per Stripe webhook event id, so a redelivered event is acknowledged
 * without running its handler again. Stripe delivers at least once and retries
 * for days, and the same event can arrive twice at the same moment.
 *
 * claimed_at marks a delivery in flight; processed_at is set once the handler
 * finished. A claim that never finishes (crash mid-handler) can be taken over
 * after five minutes (db/stripe-events.js).
 *
 * Additive only (flag for human review): one new table. No user data is
 * stored, only Stripe's event id and type. None of the protected tables
 * (users, linked_accounts, transactions, session) are touched.
 */
module.exports = {
  name: 'stripe_webhook_events',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS stripe_webhook_events (
        event_id     TEXT PRIMARY KEY,
        event_type   TEXT NOT NULL,
        attempts     INTEGER NOT NULL DEFAULT 1,
        claimed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processed_at TIMESTAMPTZ,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  },
};
