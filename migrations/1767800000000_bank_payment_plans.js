/**
 * Migration: bank_payment_plans (HEL-75)
 *
 * What a member's bank says is set up to leave their accounts: payments they
 * scheduled in their banking app, and the companies allowed to direct debit
 * them. Shown on Spending › Recurring. Every import replaces a provider's rows,
 * and disconnecting deletes them.
 *
 * No payee BSB, account, card or biller reference numbers are kept.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (one new
 * table) with an FK to the protected `users` table (ON DELETE CASCADE). Nothing
 * ALTERs users / linked_accounts / transactions / session.
 */
module.exports = {
  name: 'bank_payment_plans',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS bank_payment_plans (
        id                BIGSERIAL PRIMARY KEY,
        user_id           BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider          TEXT NOT NULL,
        kind              TEXT NOT NULL CHECK (kind IN ('scheduled', 'direct_debit')),
        account_reference TEXT NOT NULL,
        name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
        amount            NUMERIC(14,2) CHECK (amount IS NULL OR amount > 0),
        currency          TEXT NOT NULL DEFAULT 'AUD',
        next_date         DATE,
        last_date         DATE,
        final_date        DATE,
        frequency         TEXT NOT NULL DEFAULT '',
        skip_next         BOOLEAN NOT NULL DEFAULT FALSE,
        observed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS bank_payment_plans_user_idx ON bank_payment_plans (user_id, provider);
    `);
  },
};
