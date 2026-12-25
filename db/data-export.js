// Settings → "Download my data" (HEL-207). Read-only queries for the CSV zip.
// Every query is scoped by user_id in the SQL itself, and joined side tables
// repeat the user_id filter so a bad foreign key can never pull in another
// user's rows. Each query selects user_id so lib/data-export.js can drop any
// row that is not the caller's (belt and braces), then strips the column.
const pool = require('./pool');
const { onDebtSql } = require('../lib/account-settings');

const ts = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

const QUERIES = {
  linked_accounts: `
    SELECT user_id, id, institution_name, institution_type, account_reference, balance,
           connection_status, ${ts('last_synced_at')} AS last_synced_at, ${ts('created_at')} AS created_at
      FROM linked_accounts
     WHERE user_id = $1
     ORDER BY id`,
  cash_accounts: `
    SELECT user_id, id, label, institution, account_type, balance, currency, source, account_reference,
           ${ts('created_at')} AS created_at
      FROM cash_accounts
     WHERE user_id = $1
     ORDER BY id`,
  transactions: `
    SELECT t.user_id, t.id, t.post_date::text AS post_date, t.description, t.amount, t.status,
           COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text) AS account_reference,
           ${onDebtSql("COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text)")} AS on_debt,
           c.category_group, c.category, c.source AS category_source
      FROM transactions t
      LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
      LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
      LEFT JOIN transaction_categories c ON c.transaction_id = t.id AND c.user_id = $1
     WHERE t.user_id = $1
     ORDER BY t.post_date DESC NULLS LAST, t.id DESC`,
  goals: `
    SELECT user_id, id, name, type, category,
           COALESCE(NULLIF(target_amount, 0), target) AS target_amount,
           COALESCE(NULLIF(current_amount, 0), "current") AS current_amount,
           target_date::text AS target_date, description, ${ts('created_at')} AS created_at
      FROM goals
     WHERE user_id = $1
     ORDER BY id`,
  investments: `
    SELECT user_id, id, name, kind, ticker, units, value, cost_basis, currency, ${ts('updated_at')} AS updated_at
      FROM investments WHERE user_id = $1 ORDER BY id`,
  properties: `
    SELECT user_id, id, label, property_type, value, mortgage_balance, rental_income, ${ts('updated_at')} AS updated_at
      FROM properties WHERE user_id = $1 ORDER BY id`,
  super_accounts: `
    SELECT user_id, id, label, fund_name, balance, ${ts('updated_at')} AS updated_at
      FROM super_accounts WHERE user_id = $1 ORDER BY id`,
  other_assets: `
    SELECT user_id, id, label, kind, value, ${ts('updated_at')} AS updated_at
      FROM other_assets WHERE user_id = $1 ORDER BY id`,
  debts: `
    SELECT user_id, id, label, kind, balance, interest_rate, min_payment, ${ts('updated_at')} AS updated_at
      FROM debts WHERE user_id = $1 ORDER BY id`,
  budgets: `
    SELECT user_id, id, category_group, monthly_amount, ${ts('updated_at')} AS updated_at
      FROM budgets WHERE user_id = $1 ORDER BY category_group NULLS FIRST, id`,
};

function createDataExportDb(db = pool) {
  return {
    async loadDataExport(userId) {
      if (userId === undefined || userId === null || userId === '') throw new Error('A user id is required.');
      const data = {};
      for (const [key, sql] of Object.entries(QUERIES)) {
        data[key] = (await db.query(sql, [userId])).rows;
      }
      return data;
    },
  };
}

module.exports = { ...createDataExportDb(), createDataExportDb, QUERIES };
