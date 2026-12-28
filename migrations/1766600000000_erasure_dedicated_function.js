'use strict';
// Erasure switch tied to one dedicated function (follow-up to
// 1766500000000_erasure_trigger_bypass). Before this, any session could turn
// on the bypass for the protected audit tables by setting the custom GUC
// hellomaal.erasure_user itself. Now the only way in is
//
//   SELECT hellomaal_begin_erasure(<user id>)   -- one member (Reset all data)
//   SELECT hellomaal_begin_erasure(NULL)        -- every user (one-off cleanup)
//
// which records the request in erasure_log against the current transaction id.
// The protect_* triggers allow a change only when erasure_log holds a row for
// txid_current() naming that user (or NULL = all). A rolled-back transaction
// takes its row with it, and a committed row can never match a later
// transaction, so the switch still ends with the transaction. Setting the
// old GUC no longer does anything.
//
// erasure_log is append-only (trigger) and PUBLIC loses write rights on it;
// hellomaal_begin_erasure is SECURITY DEFINER with a fixed search_path. Note:
// the app connects as the schema owner, so these rights do not stop that role
// writing the log directly. The gain is one auditable entry point plus a
// permanent record of every erasure. A separate migration role would be
// needed to make it a hard privilege boundary.
// NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'erasure_dedicated_function',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS erasure_log (
        id          BIGSERIAL PRIMARY KEY,
        txid        BIGINT      NOT NULL,
        target_user BIGINT,
        db_role     TEXT        NOT NULL DEFAULT current_user,
        started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS erasure_log_txid_idx ON erasure_log (txid);
      REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON erasure_log FROM PUBLIC;

      CREATE OR REPLACE FUNCTION protect_erasure_log() RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION 'erasure log is append-only';
      END; $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS erasure_log_append_only ON erasure_log;
      CREATE TRIGGER erasure_log_append_only BEFORE UPDATE OR DELETE ON erasure_log
        FOR EACH ROW EXECUTE FUNCTION protect_erasure_log();

      CREATE OR REPLACE FUNCTION hellomaal_begin_erasure(target_user BIGINT)
      RETURNS VOID
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      BEGIN
        INSERT INTO erasure_log (txid, target_user) VALUES (txid_current(), target_user);
      END; $$;
      REVOKE ALL ON FUNCTION hellomaal_begin_erasure(BIGINT) FROM PUBLIC;

      CREATE OR REPLACE FUNCTION hellomaal_erasure_allowed(target_user BIGINT)
      RETURNS BOOLEAN
      LANGUAGE sql VOLATILE SET search_path = public, pg_temp AS $$
        SELECT EXISTS (
          SELECT 1 FROM erasure_log
          WHERE txid = txid_current()
            AND (erasure_log.target_user IS NULL OR erasure_log.target_user = $1)
        )
      $$;
    `);
  },
};
