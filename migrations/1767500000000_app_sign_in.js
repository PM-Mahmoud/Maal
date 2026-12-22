/**
 * Migration: app_sign_in
 *
 * Log-in for the iPhone app (lib/app-sign-in.js).
 *   app_sign_in_codes  the one-minute, single-use code the browser hands the
 *                      app. One row per member at most: a new code replaces
 *                      the last one.
 *   app_sign_ins       one row per signed-in iPhone. Deleting the row signs
 *                      that iPhone out.
 * Only SHA-256 hashes of the code and the key are stored. credential_version and
 * two_factor are the member's settings at log-in: a change to either ends it.
 *
 * Additive only: two new side tables. users is only referenced (rows go with
 * the account), and none of the protected tables (users, linked_accounts,
 * transactions, session) are touched.
 */
module.exports = {
  name: 'app_sign_in',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_sign_in_codes (
        user_id            BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        code_hash          TEXT NOT NULL UNIQUE,
        code_challenge     TEXT NOT NULL,
        credential_version INTEGER NOT NULL,
        two_factor         BOOLEAN NOT NULL,
        expires_at         TIMESTAMPTZ NOT NULL
      );
      CREATE TABLE IF NOT EXISTS app_sign_ins (
        id                 BIGSERIAL PRIMARY KEY,
        user_id            BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key_hash           TEXT NOT NULL UNIQUE,
        device_name        TEXT NOT NULL,
        credential_version INTEGER NOT NULL,
        two_factor         BOOLEAN NOT NULL,
        created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_used_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS app_sign_ins_by_user ON app_sign_ins (user_id, last_used_at DESC);
    `);
  },
};
