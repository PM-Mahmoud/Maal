'use strict';
// db/equity.js — employee share scheme companies and grants (HEL-153..156).
// Every query filters by user_id in the SQL itself (no RLS in Maal). DATE
// columns are returned as 'YYYY-MM-DD' text so the pure maths in
// lib/equity.js never meets a time-zone-shifted Date.
const pool = require('./pool');
const { sharedRead } = require('../lib/shared-reads');

const COMPANY_COLS = `id, user_id, name, company_type, market_value, latest_share_price, employment_status, created_at, updated_at`;
const GRANT_COLS = `id, user_id, company_id, grant_type, grant_ref, quantity, to_char(grant_date, 'YYYY-MM-DD') AS grant_date,
  exercise_price, exercised, tax_treatment, has_schedule, to_char(vesting_start, 'YYYY-MM-DD') AS vesting_start,
  vesting_months, cliff_months, vesting_frequency, show_in_net_worth, created_at, updated_at`;

const COMPANY_WRITABLE = ['name', 'company_type', 'market_value', 'latest_share_price', 'employment_status'];
const GRANT_WRITABLE = [
  'grant_type', 'grant_ref', 'quantity', 'grant_date', 'exercise_price', 'exercised', 'tax_treatment',
  'has_schedule', 'vesting_start', 'vesting_months', 'cliff_months', 'vesting_frequency', 'show_in_net_worth',
];

/** Companies with their grants (oldest first), for one user. */
const listCompaniesWithGrants = sharedRead('equity', async (userId, db = pool) => {
  const [companies, grants] = await Promise.all([
    db.query(`SELECT ${COMPANY_COLS} FROM equity_companies WHERE user_id = $1 ORDER BY created_at, id`, [userId]),
    db.query(`SELECT ${GRANT_COLS} FROM equity_grants WHERE user_id = $1 ORDER BY created_at, id`, [userId]),
  ]);
  return companies.rows.map((c) => ({ ...c, grants: grants.rows.filter((g) => String(g.company_id) === String(c.id)) }));
});

async function getCompany(userId, id, db = pool) {
  const { rows } = await db.query(`SELECT ${COMPANY_COLS} FROM equity_companies WHERE id = $1 AND user_id = $2`, [id, userId]);
  return rows[0] || null;
}

async function createCompany(userId, values, db = pool) {
  const cols = COMPANY_WRITABLE.filter((k) => values[k] !== undefined);
  const { rows } = await db.query(
    `INSERT INTO equity_companies (user_id, ${cols.join(', ')})
     VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING ${COMPANY_COLS}`,
    [userId, ...cols.map((k) => values[k])]
  );
  return rows[0];
}

async function updateCompany(userId, id, values, db = pool) {
  const cols = COMPANY_WRITABLE.filter((k) => values[k] !== undefined);
  if (!cols.length) return getCompany(userId, id, db);
  const { rows } = await db.query(
    `UPDATE equity_companies SET ${cols.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 RETURNING ${COMPANY_COLS}`,
    [id, userId, ...cols.map((k) => values[k])]
  );
  return rows[0] || null;
}

async function deleteCompany(userId, id, db = pool) {
  const { rowCount } = await db.query('DELETE FROM equity_companies WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0;
}

async function getGrant(userId, id, db = pool) {
  const { rows } = await db.query(`SELECT ${GRANT_COLS} FROM equity_grants WHERE id = $1 AND user_id = $2`, [id, userId]);
  return rows[0] || null;
}

/** Inserts only when the company belongs to the same user (returns null otherwise). */
async function createGrant(userId, companyId, values, db = pool) {
  const cols = GRANT_WRITABLE.filter((k) => values[k] !== undefined);
  const { rows } = await db.query(
    `INSERT INTO equity_grants (user_id, company_id, ${cols.join(', ')})
     SELECT $1, c.id, ${cols.map((_, i) => `$${i + 3}`).join(', ')}
       FROM equity_companies c WHERE c.id = $2 AND c.user_id = $1
     RETURNING id`,
    [userId, companyId, ...cols.map((k) => values[k])]
  );
  return rows[0] ? getGrant(userId, rows[0].id, db) : null;
}

async function updateGrant(userId, id, values, db = pool) {
  const cols = GRANT_WRITABLE.filter((k) => values[k] !== undefined);
  if (!cols.length) return getGrant(userId, id, db);
  const { rows } = await db.query(
    `UPDATE equity_grants SET ${cols.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = NOW()
      WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId, ...cols.map((k) => values[k])]
  );
  return rows[0] ? getGrant(userId, id, db) : null;
}

async function deleteGrant(userId, id, db = pool) {
  const { rowCount } = await db.query('DELETE FROM equity_grants WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0;
}

/**
 * Vested value of the grants the user shows in net worth (HEL-156). Returns 0
 * while the equity tables don't exist yet (deploy-order safety).
 */
async function visibleEquityTotal(userId, asOf = new Date(), db = pool) {
  try {
    return require('../lib/equity').visibleEquity(await (db === pool ? listCompaniesWithGrants(userId) : listCompaniesWithGrants(userId, db)), asOf).total;
  } catch (error) {
    if (error && error.code === '42P01') return 0;
    throw error;
  }
}

module.exports = {
  visibleEquityTotal,
  listCompaniesWithGrants, getCompany, createCompany, updateCompany, deleteCompany,
  getGrant, createGrant, updateGrant, deleteGrant,
};
