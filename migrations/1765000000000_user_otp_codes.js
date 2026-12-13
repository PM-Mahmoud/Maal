'use strict';

// HEL-232: one-time sign-in codes are stored as an HMAC, not as typed.
// users.otp_code is VARCHAR(6) and `users` is a protected table, so the hash
// lives in this additive side table (one live code per user). The legacy
// users.otp_code column is no longer written; clearOtp() nulls it.
module.exports = {
  name: 'user_otp_codes',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_otp_codes (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  },
};
