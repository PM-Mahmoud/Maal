// db/linked_accounts.js
// Query functions for linked_accounts table.

const { pool } = require('./auth');

async function getAccountsByUserId(userId) {
  const result = await pool.query(
    `SELECT * FROM linked_accounts WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return result.rows;
}

async function updateAccountStatus(accountId, userId, status) {
  const result = await pool.query(
    `UPDATE linked_accounts SET connection_status = $2, last_synced_at = NOW()
     WHERE id = $1 AND user_id = $3 RETURNING *`,
    [accountId, status, userId]
  );
  return result.rows[0] || null;
}

module.exports = { getAccountsByUserId, updateAccountStatus };