'use strict';
// Erasure path for the protected per-user tables (HEL: data reset/cleanup).
// raw_financial_records, calculation_audits, monthly_financial_closes and
// account_reconciliation_adjustments refuse UPDATE/DELETE while the user
// still exists, so they can only go when the user row is deleted. "Reset all
// data" and the one-off cleanup must remove them while keeping the login.
//
// Each guard now also allows the change when the transaction has set
//   SET LOCAL hellomaal.erasure_user = '<that user id>'   (one member), or
//   SET LOCAL hellomaal.erasure_user = '*'                (one-off cleanup)
// SET LOCAL ends with the transaction, so the bypass cannot leak into other
// requests. Without the setting the behaviour is unchanged.
// NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'erasure_trigger_bypass',
  up: async (client) => {
    await client.query(`
      CREATE OR REPLACE FUNCTION hellomaal_erasure_allowed(target_user BIGINT)
      RETURNS BOOLEAN AS $$
        SELECT COALESCE(current_setting('hellomaal.erasure_user', true), '') IN ('*', target_user::text)
      $$ LANGUAGE sql STABLE;

      CREATE OR REPLACE FUNCTION protect_raw_financial_record()
      RETURNS TRIGGER AS $$
      BEGIN
        IF hellomaal_erasure_allowed(OLD.user_id) THEN
          IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
          RETURN OLD;
        END IF;
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'raw financial records are immutable';
        END IF;
        -- A direct delete still has a live parent user. During the FK cascade
        -- caused by account erasure, that parent row is no longer visible.
        IF TG_OP = 'DELETE'
           AND EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
          RAISE EXCEPTION 'raw financial records may only be deleted with their user';
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;

      CREATE OR REPLACE FUNCTION protect_calculation_audit()
      RETURNS TRIGGER AS $$
      BEGIN
        IF hellomaal_erasure_allowed(OLD.user_id) THEN
          IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
          RETURN OLD;
        END IF;
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'calculation audits are immutable';
        END IF;
        IF TG_OP = 'DELETE'
           AND EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
          RAISE EXCEPTION 'calculation audits may only be deleted with their user';
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;

      CREATE OR REPLACE FUNCTION protect_monthly_financial_close() RETURNS TRIGGER AS $$
      BEGIN
        IF hellomaal_erasure_allowed(OLD.user_id) THEN
          IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
          RETURN OLD;
        END IF;
        IF EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN RAISE EXCEPTION 'monthly financial closes are immutable'; END IF;
        RETURN OLD;
      END; $$ LANGUAGE plpgsql;

      CREATE OR REPLACE FUNCTION protect_reconciliation_adjustment()
      RETURNS TRIGGER AS $$
      BEGIN
        IF hellomaal_erasure_allowed(OLD.user_id) THEN
          IF TG_OP = 'UPDATE' THEN RETURN NEW; END IF;
          RETURN OLD;
        END IF;
        IF EXISTS (SELECT 1 FROM users WHERE id = OLD.user_id) THEN
          RAISE EXCEPTION 'reconciliation adjustments are append-only; add a reversing adjustment';
        END IF;
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;
    `);
  },
};
