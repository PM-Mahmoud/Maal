// db/stripe-events.js — one row per Stripe webhook event (HEL-243).
//
// Stripe delivers each event at least once. claimEvent() lets exactly one
// delivery run the handler:
//   'claimed'     — this delivery owns the event; run the handler, then call
//                   markProcessed() on success or releaseEvent() on failure.
//   'duplicate'   — already handled; acknowledge and do nothing.
//   'in_progress' — another delivery is running it right now; ask Stripe to
//                   retry rather than acknowledging work that may still fail.
// A claim left behind by a crash can be taken over after STALE_CLAIM.
// The table holds no user data, only Stripe's event id and type.
const pool = require('./pool');

const STALE_CLAIM = '5 minutes';

async function claimEvent(eventId, eventType) {
  const claimed = await pool.query(
    `INSERT INTO stripe_webhook_events (event_id, event_type)
     VALUES ($1, $2)
     ON CONFLICT (event_id) DO UPDATE
       SET claimed_at = NOW(), attempts = stripe_webhook_events.attempts + 1
       WHERE stripe_webhook_events.processed_at IS NULL
         AND stripe_webhook_events.claimed_at < NOW() - INTERVAL '${STALE_CLAIM}'
     RETURNING event_id`,
    [eventId, String(eventType || 'unknown').slice(0, 100)]
  );
  if (claimed.rows.length) return 'claimed';
  const { rows } = await pool.query(
    'SELECT processed_at FROM stripe_webhook_events WHERE event_id = $1',
    [eventId]
  );
  return rows[0] && rows[0].processed_at ? 'duplicate' : 'in_progress';
}

async function markProcessed(eventId) {
  await pool.query(
    'UPDATE stripe_webhook_events SET processed_at = NOW() WHERE event_id = $1',
    [eventId]
  );
}

// The handler failed: free the claim so Stripe's retry can run it straight away.
async function releaseEvent(eventId) {
  await pool.query(
    `UPDATE stripe_webhook_events SET claimed_at = 'epoch'
      WHERE event_id = $1 AND processed_at IS NULL`,
    [eventId]
  );
}

module.exports = { claimEvent, markProcessed, releaseEvent, STALE_CLAIM };
