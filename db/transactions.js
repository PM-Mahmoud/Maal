// db/transactions.js
// Transaction queries: listing, categories, rules and quality inputs.

const { pool } = require('./auth');
const { getEffectiveTransactions } = require('./transaction-detail');
const { detectTransactionRelationships, indexRelationships } = require('../services/transaction-relationships');

async function getRecentTransactions(userId, limit = 10) {
  const result = await pool.query(
    `SELECT description, amount, status, post_date
     FROM transactions
     WHERE user_id = $1
     ORDER BY post_date DESC NULLS LAST, id DESC
     LIMIT $2`,
    [userId, limit]
  );
  return result.rows;
}

// Signed amounts + dates for charting cash flow (in/out) over a window.
async function getTxnsSince(userId, days = 400, limit = 1000) {
  const result = await pool.query(
    `SELECT id, post_date, amount, status
       FROM transactions
       WHERE user_id = $1 AND post_date >= CURRENT_DATE - $2::int
       ORDER BY post_date ASC
       LIMIT $3`,
    [userId, days, limit]
  );
  return result.rows;
}

// Money in and out over a window, for the score, cash runway, daily email and
// HelloMaal AI. Accounts left out of spending don't count, as on Spending.
async function getCashFlowTransactions(userId, days = 30) {
  const { spendingExclusionSql } = require('../lib/account-settings');
  const result = await pool.query(
    `SELECT t.id, t.post_date, t.amount, t.status, t.description, pd.account_reference,
            (t.post_date >= CURRENT_DATE - ($2::int - 1)
             ${spendingExclusionSql(ACCOUNT_REF_SQL)}) AS counted
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
      WHERE t.user_id = $1
        AND t.post_date BETWEEN CURRENT_DATE - ($2::int + 2) AND CURRENT_DATE
      ORDER BY t.post_date ASC, t.id ASC`,
    [userId, days]
  );
  // Detect transfers from the original bank movements, before a split changes
  // the amounts that must match across the two accounts. Three leading days and
  // the accounts left out of spending are read too, so a counterpart there
  // still identifies a transfer; counted then drops those rows.
  const relationships = indexRelationships(detectTransactionRelationships(result.rows));
  const rows = result.rows.filter((row) => row.counted).map(({ counted, ...row }) => ({
    ...row,
    relationship_type: relationships.get(String(row.id))?.type,
  }));
  return getEffectiveTransactions(userId, rows);
}

async function getTransactionsForQuality(userId) {
  const result = await pool.query(
    `SELECT id, basiq_id, amount, post_date
       FROM transactions
      WHERE user_id = $1
      ORDER BY id DESC`,
    [userId]
  );
  return result.rows;
}

// ─── Categories + rules (PR 6) ────────────────────────────────────────────
// Categories live in transaction_categories (FK to transactions) so the
// protected transactions table is never altered. All scoped by user_id.

// Link only a newly inserted transaction and a cash account that both belong
// to the caller. A provider reference survives replacement of a bank mirror.
// The caller rolls back the whole import if no row is inserted.
async function linkManualCashAccount(client, userId, transactionId, cashAccountId) {
  const result = await client.query(
    `INSERT INTO transaction_manual_accounts (transaction_id, user_id, cash_account_id, cash_account_reference)
     SELECT t.id, t.user_id,
            CASE WHEN NULLIF(ca.account_reference, '') IS NULL THEN ca.id END,
            NULLIF(ca.account_reference, '')
       FROM transactions t
       JOIN cash_accounts ca ON ca.id = $3 AND ca.user_id = $1
      WHERE t.id = $2 AND t.user_id = $1`,
    [userId, transactionId, cashAccountId]
  );
  return result.rowCount > 0;
}

// Transactions joined with their assigned category, newest first.
// Options (Accounts page, Figma page 22):
//   spendingOnly: leave out accounts the member turned "Include in spending" off for.
//   account:      only this account's transactions (its key), excluded or not.
const ACCOUNT_REF_SQL = "COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text)";
async function getTransactionsWithCategory(userId, limit = 500, { spendingOnly = false, account = null } = {}) {
  const { spendingExclusionSql } = require('../lib/account-settings');
  const params = [userId, limit];
  let filter = '';
  if (account) { params.push(account); filter = `AND ${ACCOUNT_REF_SQL} = $3`; }
  else if (spendingOnly) filter = spendingExclusionSql(ACCOUNT_REF_SQL);
  const r = await pool.query(
    `SELECT t.id, t.description, t.amount, t.status, t.post_date,
            ${ACCOUNT_REF_SQL} AS account_reference,
            c.category_group, c.category, c.source AS category_source
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
       LEFT JOIN transaction_categories c ON c.transaction_id = t.id AND c.user_id = $1
      WHERE t.user_id = $1
        ${filter}
      ORDER BY t.post_date DESC NULLS LAST, t.id DESC
      LIMIT $2`,
    params
  );
  return r.rows;
}

// Signed amounts + description for subscription detection over a window.
async function getTxnsForSubscriptions(userId, days = 400, limit = 2000) {
  const r = await pool.query(
    `SELECT id, description, amount, post_date
       FROM transactions
      WHERE user_id = $1 AND post_date >= CURRENT_DATE - $2::int
      ORDER BY post_date ASC
      LIMIT $3`,
    [userId, days, limit]
  );
  return r.rows;
}

async function listRules(userId) {
  const r = await pool.query(
    `SELECT id, name, match_type, match_text, category_group, category,
            priority, amount_direction, conditions, created_at
       FROM transaction_rules WHERE user_id = $1
       ORDER BY priority DESC, created_at ASC, id ASC`,
    [userId]
  );
  return r.rows;
}

// One rule, ownership-checked in SQL (no IDOR).
async function getRule(userId, id) {
  const r = await pool.query(
    `SELECT id, name, match_type, match_text, category_group, category,
            priority, amount_direction, conditions, created_at
       FROM transaction_rules WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return r.rows[0] || null;
}

async function createRule(userId, {
  name, match_type, match_text, category_group, category, priority, amount_direction, conditions,
}) {
  const r = await pool.query(
    `INSERT INTO transaction_rules
       (user_id, name, match_type, match_text, category_group, category,
        priority, amount_direction, conditions)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING id`,
    [
      userId, (name || '').slice(0, 80) || null, match_type || 'contains',
      String(match_text || '').slice(0, 120), category_group, category || null,
      Math.max(-100, Math.min(100, Math.round(Number(priority) || 0))),
      amount_direction || 'any',
      JSON.stringify(conditions && typeof conditions === 'object' ? conditions : {}),
    ]
  );
  return r.rows[0].id;
}

async function deleteRule(id, userId) {
  await pool.query(`DELETE FROM transaction_rules WHERE id = $1 AND user_id = $2`, [id, userId]);
}

// Upsert one transaction's category (ownership enforced via the transactions row).
async function setTransactionCategory(userId, transactionId, group, category, source = 'manual') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const owns = await client.query(
      `SELECT description, amount FROM transactions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [transactionId, userId]
    );
    if (!owns.rows.length) { await client.query('ROLLBACK'); return false; }
    await client.query(
      `INSERT INTO transaction_categories (transaction_id, user_id, category_group, category, source, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       ON CONFLICT (transaction_id)
       DO UPDATE SET category_group = EXCLUDED.category_group, category = EXCLUDED.category,
         source = EXCLUDED.source, updated_at = NOW()`,
      [transactionId, userId, group, category || null, source]
    );
    if (source === 'manual') {
      const {
        normaliseMerchantIdentity, amountDirection,
      } = require('../services/transaction-rules');
      const merchantKey = normaliseMerchantIdentity(owns.rows[0].description);
      const direction = amountDirection(owns.rows[0].amount);
      if (merchantKey && direction) await client.query(
        `INSERT INTO transaction_category_feedback
           (transaction_id, user_id, merchant_key, amount_direction, category_group, category)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (transaction_id) DO UPDATE
           SET merchant_key = EXCLUDED.merchant_key,
               amount_direction = EXCLUDED.amount_direction,
               category_group = EXCLUDED.category_group, category = EXCLUDED.category,
               updated_at = NOW()`,
        [
          transactionId, userId, merchantKey,
          direction, group, category || null,
        ]
      );
    }
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function getLearnedCategoryPreferences(userId) {
  const { rows } = await pool.query(
    `SELECT merchant_key, amount_direction, category_group, category,
            COUNT(*)::int AS confirmations,
            SUM(COUNT(*)) OVER (PARTITION BY merchant_key, amount_direction)::int AS total
       FROM transaction_category_feedback
      WHERE user_id = $1
      GROUP BY merchant_key, amount_direction, category_group, category
      ORDER BY merchant_key, amount_direction, confirmations DESC, category_group, category`,
    [userId]
  );
  return rows;
}

// Bulk-apply computed assignments (from the rules engine) in a SINGLE upsert.
// The assignments come from the user's own transactions (the apply handler reads
// them via getTransactionsWithCategory scoped by user_id), and the INSERT filters
// to transactions owned by the user, so no per-row ownership lookup is needed
// here (that check stays in the single-row setTransactionCategory helper).
// Manual categories always win: the conditional upsert never overwrites a row
// whose source is 'manual', even if the user edits it while a rule run is in
// flight (the apply handler's read-then-write window).
async function applyCategoryAssignments(userId, assignments) {
  if (!assignments.length) return 0;
  const ids = assignments.map((a) => a.transaction_id);
  const groups = assignments.map((a) => a.category_group);
  const cats = assignments.map((a) => a.category || null);
  const r = await pool.query(
    `INSERT INTO transaction_categories (transaction_id, user_id, category_group, category, source, updated_at)
     SELECT t.id, $1, x.grp, x.cat, 'rule', NOW()
       FROM unnest($2::bigint[], $3::text[], $4::text[]) AS x(tid, grp, cat)
       JOIN transactions t ON t.id = x.tid AND t.user_id = $1
     ON CONFLICT (transaction_id)
     DO UPDATE SET category_group = EXCLUDED.category_group, category = EXCLUDED.category, source = 'rule', updated_at = NOW()
       WHERE transaction_categories.source IS DISTINCT FROM 'manual'`,
    [userId, ids, groups, cats]
  );
  return r.rowCount;
}

// True when the user has any transaction row (bank-imported or manual).
// Used to treat advisor chats as possibly bank-derived for analytics consent.
async function hasAnyTransactions(userId) {
  const r = await pool.query('SELECT 1 FROM transactions WHERE user_id = $1 LIMIT 1', [userId]);
  return r.rowCount > 0;
}

module.exports = {
  ACCOUNT_REF_SQL,
  hasAnyTransactions,
  getRecentTransactions, getTxnsSince,
  getCashFlowTransactions,
  getTransactionsForQuality,
  getTransactionsWithCategory, getTxnsForSubscriptions, linkManualCashAccount,
  listRules, getRule, createRule, deleteRule, setTransactionCategory,
  getLearnedCategoryPreferences, applyCategoryAssignments,
};
