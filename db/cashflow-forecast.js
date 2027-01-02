const pool = require('./pool');
const facts = require('./transaction-facts');
const { onDebtSql } = require('../lib/account-settings');
const { recurringCandidatesSql } = require('./recurring-candidates');

/** The member's accounts, and the last 400 days of payments that could be regular. */
async function loadForecastInputs(userId) {
  const [accounts, transactions] = await Promise.all([
    pool.query(`SELECT id, label, account_reference, balance FROM cash_accounts WHERE user_id = $1 ORDER BY created_at, id`, [userId]),
    facts.withFacts(userId, () => pool.query(recurringCandidatesSql(
      `SELECT t.id, t.description, t.amount, t.status, t.post_date, d.account_reference, c.category_group,
              f.merchant_key, FALSE AS moved, t.amount AS paid
      FROM transactions t LEFT JOIN transaction_provider_details d ON d.transaction_id = t.id AND d.user_id = t.user_id
      LEFT JOIN transaction_categories c ON c.transaction_id = t.id AND c.user_id = t.user_id
      LEFT JOIN transaction_facts f ON f.transaction_id = t.id AND f.user_id = t.user_id
      WHERE t.user_id = $1 AND t.post_date >= CURRENT_DATE - 400
        AND NOT (t.amount > 0 AND ${onDebtSql('d.account_reference')})`) + ' ORDER BY source.post_date, source.id', [userId])),
  ]);
  return { accounts: accounts.rows, transactions: transactions.rows };
}
module.exports = { loadForecastInputs };
