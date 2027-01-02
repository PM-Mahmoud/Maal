'use strict';

/**
 * Migration: transaction_facts (HEL-470)
 *
 * What the app works out about each transaction: its merchant, the transfer,
 * repayment or refund it belongs to, and its automatic category. It used to be
 * worked out again on every read. db/transaction-facts.js writes it in the same
 * database transaction as the change it follows from.
 *
 * transaction_fact_state says which version of the rules and which debts a
 * member's facts were worked out with, so a change to either is noticed.
 *
 * PostgreSQL plans a query from counts it refreshes about once a minute. Until
 * then a large first import looks like a handful of rows, and each read of a
 * member's transactions goes through all of them once per transaction: 2 to 6
 * seconds at 5,000. hellomaal_count_transactions() refreshes the counts, and
 * db/transaction-facts.js calls it inside the import. It runs as the owner
 * because the app's own role may not ANALYZE a table. transactions in
 * transaction_fact_state is how many the member had when the counts were last right.
 *
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (two new
 * empty tables and one function). Nothing ALTERs users / linked_accounts /
 * transactions / session; ANALYZE reads a sample and changes no row.
 * Existing members' facts are filled in when the new version starts, or on
 * their first read if that comes sooner.
 */
module.exports = {
  name: 'transaction_facts',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS transaction_facts (
        transaction_id BIGINT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        inputs BIGINT NOT NULL,
        merchant_key TEXT NOT NULL,
        relationship TEXT,
        confidence REAL,
        pair_id BIGINT,
        loan_payment BOOLEAN NOT NULL DEFAULT FALSE,
        auto_group TEXT,
        auto_category TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_transaction_facts_related
        ON transaction_facts (user_id) WHERE relationship IS NOT NULL;
      CREATE TABLE IF NOT EXISTS transaction_fact_state (
        user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        rules TEXT NOT NULL,
        debts TEXT NOT NULL,
        transactions INTEGER NOT NULL DEFAULT 0
      );
      CREATE OR REPLACE FUNCTION hellomaal_count_transactions() RETURNS void
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
      BEGIN
        ANALYZE transactions, transaction_provider_details, transaction_manual_accounts, transaction_facts,
                transaction_categories, transaction_meta, transaction_splits;
      END $$;
      REVOKE ALL ON FUNCTION hellomaal_count_transactions() FROM PUBLIC;
    `);
  },
};
