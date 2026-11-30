'use strict';
// HEL-148 — Market watch watchlist. One row per (user, symbol) the user has
// starred. Additive only: references users but does not alter it.
module.exports = {
  name: 'market_watchlist',
  up: async (client) => {
    await client.query(`
      CREATE TABLE IF NOT EXISTS market_watchlist (
        user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, symbol)
      )
    `);
  },
};
