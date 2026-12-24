/**
 * Migration: bankfeed_b
 *
 * What bank feed B (TaleFin) needs between requests:
 * - bankfeed_b_consents: each bank login a member shares, by the number the
 *   provider refreshes it with, and when it ends.
 * - bankfeed_b_applications: each reference we sent and the report it became.
 * - bankfeed_b_scores: the Smart Score, one per report.
 *
 * Additive only: three new side tables. users is only referenced (rows go with
 * the account), and none of the protected tables (users, linked_accounts,
 * transactions, session) are touched.
 */
module.exports = {
  name: 'bankfeed_b',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS bankfeed_b_consents (
        seed_id    TEXT PRIMARY KEY,
        user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        bank_name  TEXT NOT NULL,
        expires_at TIMESTAMPTZ,
        ended_at   TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS bankfeed_b_consents_user_idx ON bankfeed_b_consents (user_id);

      CREATE TABLE IF NOT EXISTS bankfeed_b_applications (
        reference      TEXT PRIMARY KEY,
        user_id        BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seed_id        TEXT,
        application_id TEXT,
        is_refresh     BOOLEAN NOT NULL DEFAULT FALSE,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ready_at       TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS bankfeed_b_applications_user_idx ON bankfeed_b_applications (user_id, created_at);

      CREATE TABLE IF NOT EXISTS bankfeed_b_scores (
        reference     TEXT PRIMARY KEY,
        user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        score_id      TEXT NOT NULL,
        score         INTEGER CHECK (score BETWEEN 0 AND 1000),
        grade         NUMERIC(4,2),
        override_code TEXT,
        factors       JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS bankfeed_b_scores_user_idx ON bankfeed_b_scores (user_id, created_at);
    `);
  },
};
