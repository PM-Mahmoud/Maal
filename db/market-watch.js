'use strict';
// db/market-watch.js — Market watch storage (HEL-146–149).
// Every query is scoped by user_id in the SQL itself (no RLS in Maal).
const pool = require('./pool');

const WATCHLIST_LIMIT = 50;

async function listWatchlist(userId) {
  const { rows } = await pool.query(
    `SELECT symbol, name, created_at FROM market_watchlist WHERE user_id = $1 ORDER BY created_at ASC LIMIT ${WATCHLIST_LIMIT}`,
    [userId]
  );
  return rows;
}

/** Adds a symbol; returns false when the user already has WATCHLIST_LIMIT items. */
async function addToWatchlist(userId, symbol, name) {
  const { rows } = await pool.query(
    `INSERT INTO market_watchlist (user_id, symbol, name)
     SELECT $1, $2, $3
      WHERE (SELECT COUNT(*) FROM market_watchlist WHERE user_id = $1) < ${WATCHLIST_LIMIT}
     ON CONFLICT (user_id, symbol) DO UPDATE SET name = COALESCE(EXCLUDED.name, market_watchlist.name)
     RETURNING symbol`,
    [userId, symbol, name || null]
  );
  return rows.length > 0;
}

async function removeFromWatchlist(userId, symbol) {
  const { rowCount } = await pool.query(
    `DELETE FROM market_watchlist WHERE user_id = $1 AND symbol = $2`,
    [userId, symbol]
  );
  return rowCount > 0;
}

/** Tickers the user holds, for earnings ordering. Coins share tickers with listed funds, so they are left out. */
async function listHeldTickers(userId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ticker FROM investments WHERE user_id = $1 AND ticker IS NOT NULL AND ticker <> ''
        AND LOWER(COALESCE(kind, '')) <> 'crypto'`,
    [userId]
  );
  return rows.map((r) => r.ticker);
}

/** investments rows whose ticker matches one of `tickers` (exact, case-insensitive): coins only, everything else, or both (crypto: null).
 * asx: true leaves out a bare ticker that was picked as a US listing, which is another company's share. */
async function listPositionRows(userId, tickers, { crypto = false, asx = false } = {}) {
  const list = (tickers || []).map((t) => String(t).toUpperCase()).filter(Boolean);
  if (!list.length) return [];
  const { rows } = await pool.query(
    `SELECT units, value, cost_basis, currency FROM investments i
      WHERE user_id = $1 AND UPPER(TRIM(ticker)) = ANY($2::text[])
        AND (LOWER(COALESCE(kind, '')) = 'crypto') = COALESCE($3::boolean, LOWER(COALESCE(kind, '')) = 'crypto')
        AND NOT ($4::boolean AND EXISTS (
          SELECT 1 FROM invest_manual_holdings m
           WHERE m.user_id = $1 AND m.investment_id = i.id AND UPPER(m.symbol) = UPPER(TRIM(i.ticker))
             AND m.symbol NOT LIKE '%.AX' AND m.exchange ~* '^(US|NASDAQ|NYSE)'))`,
    [userId, list, crypto, asx]
  );
  return rows;
}

module.exports = { listWatchlist, addToWatchlist, removeFromWatchlist, listHeldTickers, listPositionRows, WATCHLIST_LIMIT };
