'use strict';

// Accounts page (Figma page 22) + Add account flow (Figma 145:4612–145:4862).
// HUMAN REVIEW: additive only. Adds who owns a bank account or card and its
// "account detail" (online saver, bonus saver, …) to the manual asset tables,
// an institution for cards kept in `debts`, and a side table for accounts the
// member leaves out of Spending ("Include in spending"). The protected tables
// (users, linked_accounts, transactions, session) are only referenced.
module.exports = {
  name: 'account_owner_spending',
  up: async (client) => {
    await client.query(`
      ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS owner TEXT;
      ALTER TABLE cash_accounts ADD COLUMN IF NOT EXISTS account_detail TEXT;
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS owner TEXT;
      ALTER TABLE debts ADD COLUMN IF NOT EXISTS institution TEXT;

      CREATE TABLE IF NOT EXISTS account_spending_exclusions (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_key TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, account_key)
      );
    `);
  },
};
