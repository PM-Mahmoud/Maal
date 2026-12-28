'use strict';
// db/account-settings.js — "Include in spending" choices (Accounts page).
// Every query is scoped by user_id in the SQL itself.
const pool = require('./pool');

async function listSpendingExclusions(userId) {
  const { rows } = await pool.query(
    'SELECT account_key FROM account_spending_exclusions WHERE user_id = $1 ORDER BY account_key',
    [userId]
  );
  return rows.map((r) => r.account_key);
}

async function setSpendingInclusion(userId, key, include) {
  if (include) {
    await pool.query('DELETE FROM account_spending_exclusions WHERE user_id = $1 AND account_key = $2', [userId, key]);
  } else {
    await pool.query(
      `INSERT INTO account_spending_exclusions (user_id, account_key) VALUES ($1, $2)
       ON CONFLICT (user_id, account_key) DO NOTHING`,
      [userId, key]
    );
  }
  return listSpendingExclusions(userId);
}

module.exports = { listSpendingExclusions, setSpendingInclusion };
