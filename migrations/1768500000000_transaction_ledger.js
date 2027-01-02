'use strict';

/**
 * Migration: transaction_ledger (HEL-470)
 *
 * The day, amount, account and pending mark of each transaction beside its facts,
 * so a page that adds up spending reads one table and not four. Like the facts,
 * db/transaction-facts.js writes them in the same database transaction as the
 * change they follow from. They are filled in when the new version starts.
 *
 * HUMAN REVIEW REQUIRED before applying to production: additive (one index
 * and four columns on a side table). Nothing ALTERs users / linked_accounts /
 * transactions / session.
 */
module.exports = {
  name: 'transaction_ledger',
  up: async (client) => {
    await client.query(`
      ALTER TABLE transaction_facts
        ADD COLUMN IF NOT EXISTS day DATE,
        ADD COLUMN IF NOT EXISTS amount NUMERIC,
        ADD COLUMN IF NOT EXISTS account_key TEXT,
        ADD COLUMN IF NOT EXISTS pending BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_transaction_facts_day ON transaction_facts (user_id, day DESC NULLS LAST, transaction_id DESC);
    `);
  },
};
