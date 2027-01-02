/**
 * Migration: weekly_recap_wording and weekly_recap_runs (HEL-413)
 *
 * weekly_recap_wording: the AI-written sentences of one member's weekly recap,
 * with placeholders where the figures go. No amounts are stored. facts_hash says
 * which facts the words were written for; request_id is the random id a request
 * carries in a batch, the only link between an answer and a member.
 *
 * weekly_recap_runs: one row per page of members per Sydney night, with the batch
 * it was sent in, so a restart neither sends a page twice nor forgets to collect
 * and delete a batch.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (two new
 * tables), with an FK to the protected `users` table (ON DELETE CASCADE). Nothing
 * ALTERs users / linked_accounts / transactions / session.
 */
module.exports = {
  name: 'weekly_recap_wording',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS weekly_recap_runs (
        id            BIGSERIAL PRIMARY KEY,
        run_day       DATE NOT NULL,
        after_user_id BIGINT NOT NULL DEFAULT 0,
        last_user_id  BIGINT,
        status        TEXT NOT NULL DEFAULT 'preparing'
                      CHECK (status IN ('preparing', 'sent', 'collected', 'done', 'failed')),
        batch_id      TEXT,
        attempts      INTEGER NOT NULL DEFAULT 1,
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (run_day, after_user_id)
      );
      CREATE TABLE IF NOT EXISTS weekly_recap_wording (
        user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        week_start   DATE NOT NULL,
        wording      JSONB,
        facts_hash   TEXT,
        run_id       BIGINT,
        request_id   UUID UNIQUE,
        request_hash TEXT,
        writes       INTEGER NOT NULL DEFAULT 0,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, week_start)
      );
      CREATE INDEX IF NOT EXISTS weekly_recap_wording_run_idx ON weekly_recap_wording (run_id);
    `);
  },
};
