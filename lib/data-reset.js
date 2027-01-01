'use strict';
// lib/data-reset.js — what "reset all my data" removes, shared by Settings ›
// Reset all my data (services/data-reset.js) and the one-off cleanup script
// (scripts/cleanup-old-build.js --everything).
//
// Every public table with a user_id column holds the member's financial or
// app content and is emptied for them, except the tables in KEEP: identity
// and sign-in, sessions, security logs, membership, trials and usage,
// referrals, consents, feedback, households and audit trails. The member
// keeps their login and plan and starts again from onboarding.

const KEEP = new Set([
  'users', 'session', 'user_otp_codes', 'otp_failure_events', 'security_events', 'account_unlock_tokens',
  'api_tokens', 'app_sign_in_codes', 'app_sign_ins', 'training_consents', 'usage_counters', 'user_trials', 'trials',
  'referrals', 'referral_codes', 'referral_rewards', 'waitlist', 'waitlist_emails',
  'stripe_events', 'stripe_webhook_events', 'feedback',
  'partner_audit_events', 'partner_consents', 'partner_usage_events',
  'roadmap_items', 'roadmap_votes', 'households', 'household_members', 'household_invites', 'household_invited_addresses', 'access_grants',
  'webhooks', 'webhook_deliveries', 'background_jobs', 'activity_ledger', 'operational_alerts',
  'account_settings', 'notification_preferences', 'provider_end_users', '_migrations',
]);

// Same phrase as Delete account (Mahmoud, 16 Dec 2026): the member types
// "delete my account" in a text field. Case does not matter.
const RESET_CONFIRMATION = 'DELETE MY ACCOUNT';

function isResetConfirmed(value) {
  return String(value || '').trim().toUpperCase() === RESET_CONFIRMATION;
}

const ident = (t) => `"${String(t).replace(/"/g, '""')}"`;

/** Tables a reset empties: every public base table with a user_id column, minus KEEP. */
async function resetTables(db) {
  const { rows } = await db.query(
    `SELECT DISTINCT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND c.column_name = 'user_id' AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name`
  );
  return rows.map((r) => r.table_name).filter((t) => !KEEP.has(t));
}

/**
 * Delete rows from each table, inside a transaction the caller opened.
 * `userId` null means every user (the one-off cleanup). Each delete runs under
 * a savepoint; a foreign-key wait (23503) is retried in a later pass, so the
 * order between tables never has to be kept by hand. Returns [{ table, count }].
 */
async function emptyTables(db, tables, userId = null) {
  const out = [];
  // Protected audit tables accept deletes only after this transaction has
  // called the logged erasure function for the user (NULL = every user, the
  // one-off cleanup). Migration 1766600000000_erasure_dedicated_function.
  await db.query('SELECT hellomaal_begin_erasure($1::bigint)', [userId === null ? null : userId]);
  let pending = [...tables];
  while (pending.length) {
    const failed = [];
    for (const t of pending) {
      await db.query('SAVEPOINT reset_table');
      try {
        const r = userId === null
          ? await db.query(`DELETE FROM ${ident(t)}`)
          : await db.query(`DELETE FROM ${ident(t)} WHERE user_id = $1`, [userId]);
        await db.query('RELEASE SAVEPOINT reset_table');
        out.push({ table: t, count: r.rowCount || 0 });
      } catch (error) {
        await db.query('ROLLBACK TO SAVEPOINT reset_table');
        if (error.code !== '23503') throw error;
        failed.push(t);
      }
    }
    if (failed.length === pending.length) throw new Error(`Could not empty: ${failed.join(', ')}`);
    pending = failed;
  }
  return out;
}

module.exports = { KEEP, RESET_CONFIRMATION, isResetConfirmed, resetTables, emptyTables, ident };
