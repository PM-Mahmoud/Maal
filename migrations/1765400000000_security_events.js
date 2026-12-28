'use strict';

// HEL-284: one append-only record of security-relevant events (sign-ins,
// credential changes, exports, bank connections, admin sign-ins).
//
// Additive side table: `users` is protected and is only referenced. Rows go
// with the account when it is deleted. `user_id` is NULL for admin events,
// which belong to no member. No raw IP address or user-agent string is
// stored: only a keyed hash, a coarse network label and a short device label.
module.exports = {
  name: 'security_events',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS security_events (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        outcome TEXT NOT NULL DEFAULT 'success' CHECK (outcome IN ('success', 'failure')),
        method TEXT,
        ip_hash TEXT,
        network TEXT,
        device TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS security_events_by_user
        ON security_events (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS security_events_by_type
        ON security_events (event_type, created_at DESC);
    `);
  },
};
