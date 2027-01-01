'use strict';

/**
 * Migration: household_account_shares (HEL-406)
 *
 * One row for each account a member chose to show the people in their
 * household. No row means private, so nothing is shared until its owner says
 * so. A row goes when the member leaves (the household_members key), when the
 * household ends, or when the login is deleted.
 *
 * `same_as_account` marks a joint account that two members both added: it is the
 * id of the other member's account in the same table, and the pair counts once in
 * the household total. It is an account id, not a share, so the match is still
 * there when the other member stops sharing and starts again.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one new
 * empty table). Nothing ALTERs users / linked_accounts / transactions / session.
 */
module.exports = {
  name: 'household_account_shares',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS household_account_shares (
        id BIGSERIAL PRIMARY KEY,
        household_id BIGINT NOT NULL,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_table TEXT NOT NULL CHECK (account_table IN
          ('cash_accounts','investments','properties','debts','super_accounts','other_assets')),
        account_id BIGINT NOT NULL,
        level TEXT NOT NULL DEFAULT 'balance' CHECK (level IN ('balance','transactions')),
        same_as_account BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (household_id, account_table, account_id),
        UNIQUE (household_id, account_table, same_as_account),
        FOREIGN KEY (household_id, user_id)
          REFERENCES household_members(household_id, user_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS household_account_shares_user
        ON household_account_shares(user_id);
    `);
  },
};
