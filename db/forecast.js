'use strict';
// db/forecast.js — Forecast scenarios (forecast_scenarios) and the wealth
// records a projection reads. Every query is bound to the caller's user_id in
// the SQL itself.

const pool = require('./pool');

const COLUMNS = 'id, name, settings, events, is_primary, created_at, updated_at';

function toScenario(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    settings: row.settings || {},
    events: Array.isArray(row.events) ? row.events : [],
    isPrimary: !!row.is_primary,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listScenarios(userId) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM forecast_scenarios WHERE user_id = $1 ORDER BY is_primary DESC, created_at ASC`,
    [userId],
  );
  return rows.map(toScenario);
}

async function getScenario(userId, id) {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM forecast_scenarios WHERE id = $1 AND user_id = $2`,
    [id, userId],
  );
  return toScenario(rows[0]);
}

async function countScenarios(userId) {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM forecast_scenarios WHERE user_id = $1', [userId]);
  return Number(rows[0] && rows[0].n) || 0;
}

/** The first scenario a user saves becomes their primary one. */
async function createScenario(userId, { name, settings, events }) {
  const { rows } = await pool.query(
    `INSERT INTO forecast_scenarios (user_id, name, settings, events, is_primary)
     VALUES ($1, $2, $3, $4, NOT EXISTS (SELECT 1 FROM forecast_scenarios WHERE user_id = $1))
     RETURNING ${COLUMNS}`,
    [userId, name, JSON.stringify(settings), JSON.stringify(events)],
  );
  return toScenario(rows[0]);
}

/**
 * Create a scenario only while the user holds fewer than `max`. The count and
 * insert run in one transaction under a per-user advisory lock, so concurrent
 * requests cannot both pass the cap. Returns null at the cap. A blank name
 * becomes "Scenario N".
 */
async function createScenarioIfUnder(userId, { name, settings, events }, max) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::bigint)', [userId]);
    const c = await client.query('SELECT COUNT(*)::int AS n FROM forecast_scenarios WHERE user_id = $1', [userId]);
    const n = Number(c.rows[0] && c.rows[0].n) || 0;
    if (n >= max) { await client.query('ROLLBACK'); return null; }
    const { rows } = await client.query(
      `INSERT INTO forecast_scenarios (user_id, name, settings, events, is_primary)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [userId, name || `Scenario ${n + 1}`, JSON.stringify(settings), JSON.stringify(events), n === 0],
    );
    await client.query('COMMIT');
    return toScenario(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function updateScenario(userId, id, { name, settings, events }) {
  const { rows } = await pool.query(
    `UPDATE forecast_scenarios
        SET name = COALESCE($3, name),
            settings = COALESCE($4::jsonb, settings),
            events = COALESCE($5::jsonb, events),
            updated_at = NOW()
      WHERE id = $1 AND user_id = $2
      RETURNING ${COLUMNS}`,
    [id, userId, name ?? null, settings ? JSON.stringify(settings) : null, events ? JSON.stringify(events) : null],
  );
  return toScenario(rows[0]);
}

/** Makes one scenario the default (primary) and clears the flag on the user's others, in one transaction. */
async function setPrimary(userId, id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount } = await client.query('SELECT 1 FROM forecast_scenarios WHERE id = $1 AND user_id = $2', [id, userId]);
    if (!rowCount) { await client.query('ROLLBACK'); return null; }
    await client.query('UPDATE forecast_scenarios SET is_primary = (id = $1) WHERE user_id = $2', [id, userId]);
    const { rows } = await client.query(`SELECT ${COLUMNS} FROM forecast_scenarios WHERE id = $1 AND user_id = $2`, [id, userId]);
    await client.query('COMMIT');
    return toScenario(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function deleteScenario(userId, id) {
  const { rowCount } = await pool.query('DELETE FROM forecast_scenarios WHERE id = $1 AND user_id = $2', [id, userId]);
  if (rowCount > 0) {
    // Deleting the default hands the flag to the oldest remaining scenario.
    await pool.query(
      `UPDATE forecast_scenarios SET is_primary = TRUE
        WHERE user_id = $1
          AND id = (SELECT id FROM forecast_scenarios WHERE user_id = $1 ORDER BY created_at ASC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM forecast_scenarios WHERE user_id = $1 AND is_primary)`,
      [userId],
    );
  }
  return rowCount > 0;
}

/**
 * The records a projection needs: profile (normalised), the shared asset
 * summary (same totals as the net-worth page), debts by kind and the account
 * rows the wizard lists.
 */
async function loadRecords(userId) {
  const assets = require('./assets');
  const { getProfileByUserId, normalizeProfile } = require('./profiles');
  const { findUserById } = require('./users');
  const [row, user, summary, cash, investments, superAccounts, properties, debts, other] = await Promise.all([
    getProfileByUserId(userId), findUserById(userId), assets.getAssetSummary(userId),
    assets.listCashAccounts(userId), assets.listInvestments(userId), assets.listSuperAccounts(userId),
    assets.listProperties(userId), assets.listDebts(userId), assets.listOtherAssets(userId),
  ]);
  // Amounts typed in Financial health count here as they do in net worth.
  const typed = { ...summary.typed, hecs: summary.typedHecsTotal };
  const from = 'From Financial health';
  const listed = (key, row) => (Number(typed[key]) > 0 ? [row] : []);
  return {
    profile: normalizeProfile(row, user),
    summary,
    debts: [
      ...debts,
      ...listed('homeLoan', { id: 'typed-home-loan', label: 'Home loan', kind: 'mortgage', balance: typed.homeLoan }),
      ...listed('debt', { id: 'typed-debt', label: 'Cards and loans', kind: 'other', balance: typed.debt }),
      ...listed('hecs', { id: 'typed-hecs', label: 'HECS-HELP', kind: 'hecs', balance: typed.hecs }),
    ],
    accounts: {
      cash: [...cash, ...listed('cash', { label: 'Cash and savings', institution: from, balance: typed.cash })],
      investments: [...investments, ...listed('investments', { name: 'Investments', institution: from, value: typed.investments })],
      super: [...superAccounts, ...listed('super', { label: 'Super', fund_name: from, balance: typed.super })],
      properties: [...properties, ...listed('home', { label: 'Home', value: typed.home })],
      other,
    },
  };
}

module.exports = { listScenarios, getScenario, countScenarios, createScenario, createScenarioIfUnder, updateScenario, setPrimary, deleteScenario, loadRecords, toScenario };
