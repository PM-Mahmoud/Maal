// db/transactions.js
// Transaction queries: listing, categories, rules and quality inputs.

const { pool } = require('./auth');
const { debtKind } = require('../shared/debt-kind.cjs');
const { isoDate } = require('../lib/invest-holdings');
const { sydneyDate } = require('../lib/market-brief');
const { getEffectiveTransactions } = require('./transaction-detail');
const { detectTransactionRelationships, indexRelationships } = require('../services/transaction-relationships');

// Money in and out over a window, for the score, cash runway, daily email and
// HelloMaal AI. Accounts left out of spending don't count, as on Spending.
// The window ends today in Sydney, not on the database's day: that is UTC, where
// it is still yesterday until 11 am in Sydney and 8 am in Perth.
async function getCashFlowTransactions(userId, days = 30) {
  const { spendingExclusionSql, onDebtSql } = require('../lib/account-settings');
  const result = await pool.query(
    `SELECT t.id, t.post_date, t.amount, t.status, t.description, ${ACCOUNT_REF_SQL} AS account_reference,
            ${onDebtSql(ACCOUNT_REF_SQL)} AS on_debt,
            (t.post_date >= $3::date - ($2::int - 1)
             ${spendingExclusionSql(ACCOUNT_REF_SQL)}) AS counted
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
      WHERE t.user_id = $1
        AND t.post_date BETWEEN $3::date - ($2::int + 2) AND $3::date
      ORDER BY t.post_date ASC, t.id ASC`,
    [userId, days, sydneyDate()]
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

// Days read around a range, as a refund can come 90 days after its payment.
const RELATIONSHIP_DAYS = 90;
const LOAN_KINDS = new Set(['mortgage', 'loans', 'hecs']);
/**
 * The member's transfers, card repayments, refunds and reversals: a Map of
 * transaction id → relationship. Reads every account, also those left out of
 * spending, and the days around from..to (YYYY-MM-DD, both optional), because
 * the other side of a move can sit just outside what a page shows. Without it
 * a move between the member's own accounts would look like spending.
 */
async function getRelationships(userId, { from = null, to = null } = {}) {
  const { onDebtSql } = require('../lib/account-settings');
  const { rows } = await pool.query(
    `SELECT t.id, t.post_date, t.amount, t.description, ${ACCOUNT_REF_SQL} AS account_reference,
            ${onDebtSql(ACCOUNT_REF_SQL)} AS on_debt, debt.kind AS debt_kind, debt.label AS debt_label
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
       LEFT JOIN debts debt ON debt.user_id = $1 AND debt.account_reference = pd.account_reference
      WHERE t.user_id = $1
        AND ($2::date IS NULL OR t.post_date >= $2::date - ${RELATIONSHIP_DAYS})
        AND ($3::date IS NULL OR t.post_date <= $3::date + ${RELATIONSHIP_DAYS})
      ORDER BY t.post_date DESC NULLS LAST, t.id DESC
      LIMIT 20000`,
    [userId, from, to]
  );
  // A card is a debt too, but what it is paid is not a loan repayment.
  const isLoan = (row) => row.on_debt && LOAN_KINDS.has(debtKind({ kind: row.debt_kind, label: row.debt_label }));
  return indexRelationships(detectTransactionRelationships(rows.map((row) => ({ ...row, on_loan: isLoan(row) }))));
}

/**
 * `rows` with `relationship_type` on those that have one, and `loan_repayment`
 * on money that left an account to pay one of the member's own loans.
 */
async function withRelationships(userId, rows, range) {
  if (!rows.length) return rows;
  const relationships = await getRelationships(userId, range);
  return rows.map((row) => {
    const found = relationships.get(String(row.id));
    if (!found) return row;
    return { ...row, relationship_type: found.type,
      ...(found.loan_payment_id !== undefined && String(found.loan_payment_id) === String(row.id) && { loan_repayment: true }) };
  });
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
//   from:         only transactions on or after this day (YYYY-MM-DD).
const ACCOUNT_REF_SQL = "COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text)";
async function getTransactionsWithCategory(userId, limit = 500, { spendingOnly = false, account = null, from = null } = {}) {
  const { spendingExclusionSql, onDebtSql } = require('../lib/account-settings');
  const params = [userId, limit];
  let filter = '';
  if (account) { params.push(account); filter = `AND ${ACCOUNT_REF_SQL} = $3`; }
  else if (spendingOnly) filter = spendingExclusionSql(ACCOUNT_REF_SQL);
  if (from) { params.push(from); filter += ` AND t.post_date >= $${params.length}::date`; }
  const r = await pool.query(
    `SELECT t.id, t.description, t.amount, t.status, t.post_date,
            ${ACCOUNT_REF_SQL} AS account_reference,
            ${onDebtSql(ACCOUNT_REF_SQL)} AS on_debt,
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

// Id, description and account of every payment out, to find the ones that belong to a
// recurring merchant.
async function getPaymentsOut(userId, limit = 20000) {
  const r = await pool.query(
    `SELECT t.id, t.description, ${ACCOUNT_REF_SQL} AS account_reference
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
      WHERE t.user_id = $1 AND t.amount < 0
      ORDER BY t.post_date DESC NULLS LAST, t.id DESC
      LIMIT $2`,
    [userId, limit]
  );
  return r.rows;
}

// A row the member entered or imported from a CSV. Bank rows carry the
// provider's id (basiq_id) or its details, and must match the bank.
const OWN_ENTRY_SQL = `t.basiq_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM transaction_provider_details own WHERE own.transaction_id = t.id AND own.user_id = t.user_id)`;

// Delete transactions the member entered. Bank rows in `ids` are left alone.
// Categories, splits, tags and notes go with the row (ON DELETE CASCADE); the
// raw_financial_records copy saved when it was added stays.
async function deleteOwnTransactions(userId, ids) {
  const r = await pool.query(
    `DELETE FROM transactions t
      WHERE t.user_id = $1 AND t.id = ANY($2::bigint[]) AND ${OWN_ENTRY_SQL}`,
    [userId, ids]
  );
  return r.rowCount;
}

// Change the amount or date of a transaction the member entered. Returns
// { ok }, or { error: 'not_found' | 'split' }: a split must keep adding up to
// the amount, so it has to be removed first.
async function updateOwnTransaction(userId, id, patch) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [row] } = await client.query(
      `SELECT t.amount FROM transactions t
        WHERE t.id = $1 AND t.user_id = $2 AND ${OWN_ENTRY_SQL} FOR UPDATE`,
      [id, userId]
    );
    if (!row) { await client.query('ROLLBACK'); return { error: 'not_found' }; }
    if (patch.amount !== undefined && patch.amount !== Number(row.amount)) {
      const split = await client.query(
        'SELECT 1 FROM transaction_splits WHERE transaction_id = $1 AND user_id = $2 LIMIT 1', [id, userId]
      );
      if (split.rows.length) { await client.query('ROLLBACK'); return { error: 'split' }; }
      // The learned category is kept per direction (money in or out).
      await client.query(
        'UPDATE transaction_category_feedback SET amount_direction = $3 WHERE transaction_id = $1 AND user_id = $2',
        [id, userId, patch.amount < 0 ? 'debit' : 'credit']
      );
    }
    await client.query(
      `UPDATE transactions SET amount = COALESCE($3::numeric, amount), post_date = COALESCE($4::date, post_date)
        WHERE id = $1 AND user_id = $2`,
      [id, userId, patch.amount ?? null, patch.post_date ?? null]
    );
    await client.query('COMMIT');
    return { ok: true };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

// The member's rules in the order they are tried: the first match wins, so a
// new rule beats an older one that covers the same transactions.
async function listRules(userId) {
  const r = await pool.query(
    `SELECT id, name, match_type, match_text, category_group, category,
            priority, amount_direction, conditions, created_at
       FROM transaction_rules WHERE user_id = $1
       ORDER BY priority DESC, created_at DESC, id DESC`,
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
// flight (the apply handler's read-then-write window). Returns how many rows
// changed: one already in the rule's category is left as it is.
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
       WHERE transaction_categories.source IS DISTINCT FROM 'manual'
         AND (transaction_categories.category_group, transaction_categories.category, transaction_categories.source)
             IS DISTINCT FROM (EXCLUDED.category_group, EXCLUDED.category, EXCLUDED.source)`,
    [userId, ids, groups, cats]
  );
  return r.rowCount;
}

// Run the member's rules over transactions that were just added.
async function applyRulesToNewTransactions(userId, ids) {
  if (!ids.length) return 0;
  const rules = await listRules(userId);
  if (!rules.length) return 0;
  const { computeAssignments, withEffectiveCategory } = require('../services/transaction-rules');
  const { rows } = await pool.query(
    `SELECT id, description, amount, post_date FROM transactions
      WHERE user_id = $1 AND id = ANY($2::bigint[])`,
    [userId, ids]
  );
  const days = rows.map((row) => isoDate(row.post_date)).filter(Boolean).sort();
  const related = await withRelationships(userId, rows, { from: days[0], to: days.at(-1) });
  return applyCategoryAssignments(userId, computeAssignments(rules, withEffectiveCategory(related)));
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
  getCashFlowTransactions,
  getTransactionsForQuality, getRelationships, withRelationships,
  getTransactionsWithCategory, getPaymentsOut, linkManualCashAccount,
  deleteOwnTransactions, updateOwnTransaction, applyRulesToNewTransactions,
  listRules, getRule, createRule, deleteRule, setTransactionCategory,
  getLearnedCategoryPreferences, applyCategoryAssignments,
};
