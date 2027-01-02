const pool = require('./pool');
const facts = require('./transaction-facts');
const { onDebtSql } = require('../lib/account-settings');
const { recurringCandidatesSql } = require('./recurring-candidates');

/** The member's accounts, and the last 400 days of payments that could be regular. */
async function loadForecastInputs(userId) {
  const [accounts, transactions] = await Promise.all([
    pool.query(`SELECT id, label, account_reference, balance FROM cash_accounts WHERE user_id = $1 ORDER BY created_at, id`, [userId]),
    facts.withFacts(userId, () => pool.query(recurringCandidatesSql(
      `SELECT f.transaction_id AS id, f.pending, f.day AS post_date, d.account_reference,
              f.merchant_key, FALSE AS moved, f.amount AS paid
      FROM transaction_facts f
      LEFT JOIN transaction_provider_details d ON d.transaction_id = f.transaction_id AND d.user_id = $1
      WHERE f.user_id = $1 AND f.day >= CURRENT_DATE - 400
        AND NOT (f.amount > 0 AND ${onDebtSql('d.account_reference')})`,
      { columns: 't.description, t.amount, t.status, c.category_group',
        joins: 'LEFT JOIN transaction_categories c ON c.transaction_id = source.id AND c.user_id = $1' }) + ' ORDER BY source.post_date, source.id', [userId])),
  ]);
  return { accounts: accounts.rows, transactions: transactions.rows };
}
module.exports = { loadForecastInputs };
