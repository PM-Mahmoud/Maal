'use strict';

// HEL-235: wrong one-time codes are counted per (account, network), plus an
// account-wide daily ceiling, so a stranger who knows an email address can no
// longer lock the real owner out. users.otp_attempts / otp_locked_until are
// left in place (unused by /verify-email). `users` is a protected table, so
// this is an additive side table. IPs are stored only as an HMAC.
module.exports = {
  name: 'otp_failure_events',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS otp_failure_events (
        id BIGSERIAL PRIMARY KEY,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        ip_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS otp_failure_events_user_created_idx
        ON otp_failure_events (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS otp_failure_events_user_ip_created_idx
        ON otp_failure_events (user_id, ip_hash, created_at DESC);
    `);
  },
};
