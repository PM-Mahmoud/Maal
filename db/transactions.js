// db/transactions.js
// Basiq transactions persisted at sync time (see routes/basiq.js).

const { pool } = require('./auth');
const { mapBasiqTransaction } = require('../lib/basiq-mapping');
const { getEffectiveTransactions } = require('./transaction-detail');
const { detectTransactionRelationships, indexRelationships } = require('../services/transaction-relationships');

async function getTransactionIncrementalSince(userId, overlapDays = 7) {
  const { rows } = await pool.query(
    `SELECT (last_post_date - $2::int)::text AS since
       FROM transaction_sync_cursors
      WHERE user_id = $1 AND provider = 'basiq' AND last_post_date IS NOT NULL`,
    [userId, Math.max(0, Number(overlapDays) || 0)]
  );
  return rows[0]?.since || null;
}

async function upsertBasiqTransactions(userId, txns) {
  const client = await pool.connect();
  let saved = 0;
  try {
    await client.query('BEGIN');
    const mapped = txns.map(mapBasiqTransaction).filter(Boolean);
    const removed = await client.query(
      `DELETE FROM transactions
        WHERE user_id = $1 AND status = 'pending' AND basiq_id IS NOT NULL`,
      [userId]
    );
    for (const t of mapped) {
      const inserted = await client.query(
        `INSERT INTO transactions (user_id, basiq_id, description, amount, status, post_date)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, basiq_id) WHERE basiq_id IS NOT NULL DO UPDATE
           SET description = EXCLUDED.description,
               amount = EXCLUDED.amount,
               status = EXCLUDED.status,
               post_date = EXCLUDED.post_date
         RETURNING id`,
        [userId, t.basiq_id, t.description, t.amount, t.status, t.post_date]
      );
      if (t.account_reference) {
        await client.query(
          `INSERT INTO transaction_provider_details
             (transaction_id, user_id, account_reference, balance_after, provider_posted_at, observed_at)
           VALUES ($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (transaction_id)
           DO UPDATE SET account_reference = EXCLUDED.account_reference,
             balance_after = EXCLUDED.balance_after,
             provider_posted_at = EXCLUDED.provider_posted_at, observed_at = NOW()`,
          [inserted.rows[0].id, userId, t.account_reference, t.balance_after, t.provider_posted_at]
        );
      } else {
        await client.query(
          'DELETE FROM transaction_provider_details WHERE transaction_id = $1 AND user_id = $2',
          [inserted.rows[0].id, userId]
        );
      }
      saved++;
    }
    const lastPostDate = mapped
      .filter((row) => row.status === 'posted' && row.post_date)
      .map((row) => row.post_date)
      .sort()
      .at(-1) || null;
    const pendingSaved = mapped.filter((row) => row.status === 'pending').length;
    await client.query(
      `INSERT INTO transaction_sync_cursors
         (user_id, provider, last_post_date, last_synced_at, last_saved_count,
          last_pending_removed, last_pending_saved)
       VALUES ($1, 'basiq', $2, NOW(), $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE
         SET last_post_date = GREATEST(
               transaction_sync_cursors.last_post_date, EXCLUDED.last_post_date
             ),
             last_synced_at = NOW(), last_saved_count = EXCLUDED.last_saved_count,
             last_pending_removed = EXCLUDED.last_pending_removed,
             last_pending_saved = EXCLUDED.last_pending_saved`,
      [userId, lastPostDate, saved, removed.rowCount, pendingSaved]
    );
    await client.query('COMMIT');
    return {
      saved,
      pending_removed: removed.rowCount,
      pending_saved: pendingSaved,
      last_post_date: lastPostDate,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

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

async function getCashFlowTransactions(userId, days = 30) {
  const result = await pool.query(
    `SELECT t.id, t.post_date, t.amount, t.status, t.description, pd.account_reference,
            t.post_date >= CURRENT_DATE - ($2::int - 1) AS in_window
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
      WHERE t.user_id = $1
        AND t.post_date BETWEEN CURRENT_DATE - ($2::int + 2) AND CURRENT_DATE
      ORDER BY t.post_date ASC, t.id ASC`,
    [userId, days]
  );
  // Detect transfers from the original bank movements, before a split changes
  // the amounts that must match across the two accounts. Three leading days
  // allow a counterpart just outside the window to identify a transfer.
  const relationships = indexRelationships(detectTransactionRelationships(result.rows));
  const rows = result.rows.filter((row) => row.in_window).map(({ in_window, ...row }) => ({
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
async function getTransactionsWithCategory(userId, limit = 500) {
  const r = await pool.query(
    `SELECT t.id, t.description, t.amount, t.status, t.post_date,
            COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text) AS account_reference,
            c.category_group, c.category, c.source AS category_source
       FROM transactions t
       LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1
       LEFT JOIN transaction_categories c ON c.transaction_id = t.id AND c.user_id = $1
      WHERE t.user_id = $1
      ORDER BY t.post_date DESC NULLS LAST, t.id DESC
      LIMIT $2`,
    [userId, limit]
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
  hasAnyTransactions,
  upsertBasiqTransactions, getTransactionIncrementalSince,
  getRecentTransactions, getTxnsSince,
  getCashFlowTransactions,
  getTransactionsForQuality,
  getTransactionsWithCategory, getTxnsForSubscriptions, linkManualCashAccount,
  listRules, getRule, createRule, deleteRule, setTransactionCategory,
  getLearnedCategoryPreferences, applyCategoryAssignments,
};
