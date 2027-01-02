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
 * HUMAN REVIEW REQUIRED before applying to production: purely additive (two new
 * empty tables). Nothing ALTERs users / linked_accounts / transactions / session.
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
        debts TEXT NOT NULL
      );
    `);
  },
};
