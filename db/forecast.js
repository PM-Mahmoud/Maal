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

async function deleteScenario(userId, id) {
  const { rowCount } = await pool.query('DELETE FROM forecast_scenarios WHERE id = $1 AND user_id = $2', [id, userId]);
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
  return {
    profile: normalizeProfile(row, user),
    summary,
    debts,
    accounts: { cash, investments, super: superAccounts, properties, other },
  };
}

module.exports = { listScenarios, getScenario, countScenarios, createScenario, updateScenario, deleteScenario, loadRecords, toScenario };
