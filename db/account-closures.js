'use strict';
// db/account-closures.js: HEL-193 Mark as closed / Reopen.
// Every query is scoped by user_id in the SQL itself (no RLS in Maal).
// Nothing here touches snapshot tables, so past net worth history stays as it was.
const pool = require('./pool');
const { NAME_COLUMNS, isProviderReference } = require('../lib/account-preferences');
const { closureKey, closeDate } = require('../lib/account-closures');

async function setProviderInclude(client, userId, row, include) {
  if (!isProviderReference(row.account_reference)) return;
  // A provider import rewrites the row; this keeps the choice across imports.
  await client.query(
    `INSERT INTO account_preferences (user_id, account_key, include_in_net_worth)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, account_key) DO UPDATE SET
       include_in_net_worth = EXCLUDED.include_in_net_worth, updated_at = NOW()`,
    [userId, row.account_reference, include]
  );
}

async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query(result && result.rollback ? 'ROLLBACK' : 'COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockAccount(client, userId, table, id) {
  if (!NAME_COLUMNS[table]) throw new Error('Unsupported account table');
  const { rows } = await client.query(
    `SELECT * FROM ${table} WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [id, userId]
  );
  return rows[0] || null;
}

/**
 * Close one of the user's accounts as of today. Returns
 * { status: 'closed', closure } | { status: 'not_found' } | { status: 'already_closed', closure }.
 */
async function closeAccount(userId, table, id, { now = new Date() } = {}) {
  return inTransaction(async (client) => {
    const row = await lockAccount(client, userId, table, id);
    if (!row) return { status: 'not_found', rollback: true };
    const key = closureKey(table, row);
    const { rows } = await client.query(
      `INSERT INTO account_closures (user_id, account_key, account_table, account_id, closed_on, include_before)
       VALUES ($1, $2, $3, $4, $5::date, $6)
       ON CONFLICT (user_id, account_key) DO NOTHING
       RETURNING *`,
      [userId, key, table, row.id, closeDate(now), row.include_in_net_worth !== false]
    );
    if (!rows[0]) {
      const existing = await client.query(
        'SELECT * FROM account_closures WHERE user_id = $1 AND account_key = $2', [userId, key]
      );
      return { status: 'already_closed', closure: existing.rows[0] || null, rollback: true };
    }
    await client.query(
      `UPDATE ${table} SET include_in_net_worth = FALSE WHERE id = $1 AND user_id = $2`,
      [row.id, userId]
    );
    await setProviderInclude(client, userId, row, false);
    return { status: 'closed', closure: rows[0] };
  });
}

/**
 * Reopen a closed account and restore its earlier "Show in net worth" choice.
 * Returns { status: 'reopened', include } | { status: 'not_found' } | { status: 'not_closed' }.
 */
async function reopenAccount(userId, table, id) {
  return inTransaction(async (client) => {
    const row = await lockAccount(client, userId, table, id);
    if (!row) return { status: 'not_found', rollback: true };
    const { rows } = await client.query(
      'DELETE FROM account_closures WHERE user_id = $1 AND account_key = $2 RETURNING include_before',
      [userId, closureKey(table, row)]
    );
    if (!rows[0]) return { status: 'not_closed', rollback: true };
    const include = rows[0].include_before !== false;
    await client.query(
      `UPDATE ${table} SET include_in_net_worth = $3 WHERE id = $1 AND user_id = $2`,
      [row.id, userId, include]
    );
    await setProviderInclude(client, userId, row, include);
    return { status: 'reopened', include };
  });
}

/** True when this account row is closed. Uses the caller's client (inside its transaction). */
async function isClosed(client, userId, table, row) {
  const { rows } = await client.query(
    'SELECT 1 FROM account_closures WHERE user_id = $1 AND account_key = $2',
    [userId, closureKey(table, row)]
  );
  return rows.length > 0;
}

async function listClosures(userId) {
  const { rows } = await pool.query(
    `SELECT account_key, account_table, account_id, closed_on
       FROM account_closures WHERE user_id = $1
      ORDER BY closed_on DESC, account_key`,
    [userId]
  );
  return rows;
}

module.exports = { closeAccount, reopenAccount, isClosed, listClosures };
