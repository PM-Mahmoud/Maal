/**
 * Migration: waitlist_unsubscribe
 *
 * Every waitlist email needs a working unsubscribe link (Spam Act 2003). Each
 * row gets its own random token for that link, and the time its owner used it.
 *
 * Additive only: two columns and an index on waitlist_emails. Existing rows get
 * a token from the default. None of the protected tables (users,
 * linked_accounts, transactions, session) are touched.
 */
module.exports = {
  name: 'waitlist_unsubscribe',
  up: async (client) => {
    await client.query(`
      ALTER TABLE waitlist_emails
        ADD COLUMN IF NOT EXISTS unsubscribe_token UUID NOT NULL DEFAULT gen_random_uuid(),
        ADD COLUMN IF NOT EXISTS unsubscribed_at   TIMESTAMPTZ
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS waitlist_emails_unsubscribe_token_idx
        ON waitlist_emails (unsubscribe_token)
    `);
  },
};
