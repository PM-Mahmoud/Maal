'use strict';
// Invest (redesign session 3, HEL-145): manual holdings added from the Invest
// pages. The holding itself is written to the existing `investments` table
// (same columns as the manual asset path, so net worth counts it unchanged);
// this additive side table keeps the listing detail the compatibility row
// cannot hold: exact unit cost and last price, purchase date and the account
// name the member typed. FK-only: references users and investments, alters
// neither. NEEDS HUMAN REVIEW before merge.
module.exports = {
  name: 'invest_manual_holdings',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS invest_manual_holdings (
        investment_id BIGINT PRIMARY KEY REFERENCES investments(id) ON DELETE CASCADE,
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        exchange TEXT,
        account_name TEXT NOT NULL DEFAULT 'Manual holdings',
        unit_cost NUMERIC(20,6),
        purchase_date DATE,
        last_price NUMERIC(20,6),
        last_price_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_invest_manual_holdings_user ON invest_manual_holdings(user_id);
    `);
  },
};
