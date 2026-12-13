/**
 * Migration: waitlist_double_opt_in
 *
 * Double opt-in for the waitlist. An address only counts as on the waitlist
 * (eligible for invites and marketing) once its owner clicks the emailed
 * confirm link. Only the sha256 hash of the token is stored.
 *
 * Additive only: three nullable columns and an index on waitlist_emails. None
 * of the protected tables (users, linked_accounts, transactions, session) are
 * touched.
 *
 * GRANDFATHERING (flag for human review): rows that already gave contact
 * consent are backfilled as confirmed (confirmed_at = COALESCE(consent_at,
 * created_at)) so the existing waitlist is not silently dropped. Rows without
 * consent stay unconfirmed.
 */
module.exports = {
  name: 'waitlist_double_opt_in',
  up: async (client) => {
    await client.query(`
      ALTER TABLE waitlist_emails
        ADD COLUMN IF NOT EXISTS confirmed_at       TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS confirm_token_hash TEXT,
        ADD COLUMN IF NOT EXISTS confirm_expires_at TIMESTAMPTZ
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS waitlist_emails_confirm_token_idx
        ON waitlist_emails (confirm_token_hash)
    `);
    await client.query(`
      UPDATE waitlist_emails
         SET confirmed_at = COALESCE(consent_at, created_at)
       WHERE consent_contact = TRUE AND confirmed_at IS NULL
    `);
  },
};
