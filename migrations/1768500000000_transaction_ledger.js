'use strict';

/**
 * Migration: transaction_ledger (HEL-470)
 *
 * The day, amount, account and pending mark of each transaction beside its facts,
 * so a page that adds up spending reads one table and not four. Like the facts,
 * db/transaction-facts.js writes them in the same database transaction as the
 * change they follow from. They are filled in when the new version starts.
 *
 * PostgreSQL plans a query from counts it refreshes about once a minute. Until
 * then a large first import looks like a handful of rows, and each read of a
 * member's transactions goes through all of them once per transaction: 2 to 6
 * seconds at 5,000. hellomaal_count_transactions() refreshes the counts, and
 * db/transaction-facts.js calls it inside the import. It runs as the owner
 * because the app's own role may not ANALYZE a table.
 *
 * transaction_fact_state.transactions is how many the member had when the
 * counts were last right.
 *
 * HUMAN REVIEW REQUIRED before applying to production: additive (one function,
 * one index, and columns on two side tables). Nothing ALTERs users / linked_accounts /
 * transactions / session; ANALYZE reads a sample and changes no row.
 */
module.exports = {
  name: 'transaction_ledger',
  up: async (client) => {
    await client.query(`
      ALTER TABLE transaction_fact_state ADD COLUMN IF NOT EXISTS transactions INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE transaction_facts
        ADD COLUMN IF NOT EXISTS day DATE,
        ADD COLUMN IF NOT EXISTS amount NUMERIC,
        ADD COLUMN IF NOT EXISTS account_key TEXT,
        ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_transaction_facts_day ON transaction_facts (user_id, day DESC NULLS LAST, transaction_id DESC);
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
