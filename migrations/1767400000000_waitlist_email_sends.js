/**
 * Migration: waitlist_email_sends
 *
 * Remembers who has been sent each waitlist-wide email (the January update, the
 * invite reminder, the opening email), so nobody gets the same one twice, even
 * if a send is stopped and carried on later.
 *
 * Additive only: one new side table. waitlist_emails is only referenced, and
 * none of the protected tables (users, linked_accounts, transactions, session)
 * are touched.
 */
module.exports = {
  name: 'waitlist_email_sends',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS waitlist_email_sends (
        campaign     TEXT NOT NULL,
        waitlist_id  INTEGER NOT NULL REFERENCES waitlist_emails(id) ON DELETE CASCADE,
        status       TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
        attempts     INTEGER NOT NULL DEFAULT 1,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (campaign, waitlist_id)
      )
    `);
  },
};
