/**
 * Migration: provider_end_users
 *
 * Which user id a bank-feed provider knows each member by. Saved before the
 * member is sent to the consent page, so a consent they give and then abandon
 * can still be withdrawn, and one provider user can never serve two members.
 *
 * Additive only: one new side table. users is only referenced (rows go with
 * the account), and none of the protected tables (users, linked_accounts,
 * transactions, session) are touched.
 */
module.exports = {
  name: 'provider_end_users',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS provider_end_users (
        user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider         TEXT NOT NULL,
        provider_user_id TEXT NOT NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, provider),
        UNIQUE (provider, provider_user_id)
      );
      INSERT INTO provider_end_users (user_id, provider, provider_user_id)
        SELECT user_id, provider, provider_user_id FROM provider_connections
         WHERE provider = 'bankfeed-a' AND provider_user_id IS NOT NULL
        ON CONFLICT DO NOTHING;
    `);
  },
};
