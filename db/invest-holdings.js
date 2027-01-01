'use strict';
// db/invest-holdings.js — queries for the Invest pages (redesign session 3).
// Every statement filters by user_id in the SQL itself.

function createInvestDb(pool = require('./pool')) {
  /** investments rows + manual side-table detail + linked institution name. */
  async function listHoldingRows(userId) {
    const { rows } = await pool.query(
      `SELECT i.id, i.name, i.kind, i.ticker, i.units, i.value, i.cost_basis, i.currency,
              i.source, i.account_reference, i.include_in_net_worth, i.created_at, i.updated_at,
              m.investment_id AS manual_id, m.symbol AS manual_symbol, m.exchange AS manual_exchange, m.account_name AS manual_account,
              m.unit_cost AS manual_unit_cost, m.last_price AS manual_last_price,
              m.purchase_date AS manual_purchase_date,
              COALESCE(la.institution_name, CASE WHEN i.source = 'connected' THEN m.account_name END) AS institution
         FROM investments i
         LEFT JOIN invest_manual_holdings m
           ON m.investment_id = i.id AND m.user_id = i.user_id
         LEFT JOIN LATERAL (
           SELECT l.institution_name FROM linked_accounts l
            WHERE l.user_id = i.user_id AND i.account_reference IS NOT NULL
              AND l.account_reference = i.account_reference
            ORDER BY l.id DESC LIMIT 1
         ) la ON TRUE
        WHERE i.user_id = $1
        ORDER BY i.value DESC, i.id`,
      [userId]
    );
    return rows;
  }

  /** Daily investments balance from net-worth snapshots, oldest first. */
  async function listInvestSeries(userId, days) {
    const { rows } = await pool.query(
      `SELECT snap_date, invest_balance FROM net_worth_snapshots
        WHERE user_id = $1 AND snap_date >= CURRENT_DATE - $2::int
        ORDER BY snap_date`,
      [userId, days]
    );
    return rows.map((r) => ({
      date: r.snap_date instanceof Date ? r.snap_date.toISOString().slice(0, 10) : String(r.snap_date).slice(0, 10),
      value: Number(r.invest_balance) || 0,
    }));
  }

  /**
   * Daily value of each investment: { date: { key: value } }. Keys are the
   * net-worth snapshot keys: `investment:<id>`, or the account reference for a
   * linked account (`references`).
   */
  async function listInvestAccountSeries(userId, references, days) {
    const { rows } = await pool.query(
      `SELECT snap_date::text AS date, account_key, net_worth FROM account_net_worth_snapshots
        WHERE user_id = $1 AND (account_key LIKE 'investment:%' OR account_key = ANY($2::text[]))
          AND snap_date >= CURRENT_DATE - $3::int`,
      [userId, references, days]
    );
    const byDate = {};
    for (const r of rows) (byDate[r.date] ||= {})[r.account_key] = Number(r.net_worth) || 0;
    return byDate;
  }

  /** Create a manual holding: compatibility investments row + side-table detail, atomically. */
  async function createManualHolding(userId, h, figures) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO investments (user_id, name, kind, ticker, units, value, cost_basis, currency, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'AUD','manual') RETURNING id`,
        [userId, h.name, h.kind, h.symbol, h.units, figures.value_whole, figures.cost_whole]
      );
      const id = rows[0].id;
      await client.query(
        `INSERT INTO invest_manual_holdings
           (investment_id, user_id, symbol, exchange, account_name, unit_cost, purchase_date, last_price, last_price_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())`,
        [id, userId, h.symbol, h.exchange, h.account_name, h.unit_cost, h.purchase_date, figures.price || null]
      );
      await client.query('COMMIT');
      return String(id);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Delete a holding the user entered by hand: one added on the Invest pages,
   * or one saved by the earlier manual asset forms (no side row). Rows a bank
   * feed wrote are not touched here. The side row cascades.
   */
  async function deleteManualHolding(userId, id) {
    const { rows } = await pool.query(
      `DELETE FROM investments
        WHERE id = $2 AND user_id = $1 AND COALESCE(source, 'manual') = 'manual'
        RETURNING id`,
      [userId, id]
    );
    return rows.length > 0;
  }

  /**
   * Update a hand-entered holding owned by the user (both rows, atomically).
   * A holding saved by the earlier manual asset forms has no side row yet:
   * the first edit adds one, so its account and purchase date are kept.
   */
  async function updateManualHolding(userId, id, h, figures) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE investments SET units = $3, value = $4, cost_basis = $5, updated_at = NOW()
          WHERE id = $2 AND user_id = $1 AND COALESCE(source, 'manual') = 'manual'
         RETURNING id`,
        [userId, id, h.units, figures.value_whole, figures.cost_whole]
      );
      if (!rows.length) { await client.query('ROLLBACK'); return false; }
      await client.query(
        `INSERT INTO invest_manual_holdings
           (investment_id, user_id, symbol, account_name, unit_cost, purchase_date, last_price)
         VALUES ($2, $1, $3, $4, $5, $6, $7)
         ON CONFLICT (investment_id) DO UPDATE
           SET exchange = CASE WHEN invest_manual_holdings.symbol = EXCLUDED.symbol THEN invest_manual_holdings.exchange END,
               symbol = EXCLUDED.symbol, account_name = EXCLUDED.account_name, unit_cost = EXCLUDED.unit_cost,
               purchase_date = EXCLUDED.purchase_date, last_price = EXCLUDED.last_price, updated_at = NOW()
         WHERE invest_manual_holdings.user_id = $1`,
        [userId, id, h.symbol, h.account_name, h.unit_cost, h.purchase_date, figures.price || null]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Distinct manual account names the user has used. */
  async function listManualAccountNames(userId) {
    const { rows } = await pool.query(
      `SELECT DISTINCT m.account_name FROM invest_manual_holdings m
         JOIN investments i ON i.id = m.investment_id AND i.user_id = $1 AND COALESCE(i.source, 'manual') <> 'connected'
        WHERE m.user_id = $1 ORDER BY m.account_name`,
      [userId]
    );
    return rows.map((r) => r.account_name);
  }

  return { listHoldingRows, listInvestSeries, listInvestAccountSeries, createManualHolding, updateManualHolding, deleteManualHolding, listManualAccountNames };
}

module.exports = createInvestDb();
module.exports.createInvestDb = createInvestDb;
