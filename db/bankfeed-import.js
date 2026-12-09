'use strict';

// Additive persistence for the sandbox bank-feed providers. Writes only to
// linked_accounts / transactions rows that carry the provider's own reference
// prefix, always filtered by user_id.

const pool = require('./pool');

function createStore(providerId) {
  const likePrefix = `${providerId}:%`;

  async function replaceAccounts(userId, accounts) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `DELETE FROM linked_accounts WHERE user_id = $1 AND account_reference LIKE $2`,
        [userId, likePrefix]
      );
      for (const account of accounts) {
        await client.query(
          `INSERT INTO linked_accounts
             (user_id, institution_name, institution_type, account_reference, balance, connection_status)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            userId, account.institution_name, account.institution_type,
            account.account_reference, account.balance,
            account.status === 'active' ? 'active' : 'disconnected',
          ]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function upsertTransactions(userId, transactions, options = {}) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `DELETE FROM transactions
          WHERE user_id = $1 AND status = 'pending' AND basiq_id LIKE $2`,
        [userId, likePrefix]
      );
      let saved = 0;
      for (const transaction of transactions) {
        const { rows } = await client.query(
          `INSERT INTO transactions (user_id, basiq_id, description, amount, status, post_date)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (user_id, basiq_id) WHERE basiq_id IS NOT NULL DO UPDATE
             SET description = EXCLUDED.description, amount = EXCLUDED.amount,
                 status = EXCLUDED.status, post_date = EXCLUDED.post_date
           RETURNING id`,
          [userId, transaction.provider_id, transaction.description, transaction.amount, transaction.status, transaction.post_date]
        );
        await client.query(
          `INSERT INTO transaction_provider_details
             (transaction_id, user_id, account_reference, observed_at)
           VALUES ($1,$2,$3,NOW())
           ON CONFLICT (transaction_id) DO UPDATE
             SET account_reference = EXCLUDED.account_reference, observed_at = NOW()`,
          [rows[0].id, userId, transaction.account_reference]
        );
        saved++;
      }
      let staleRemoved = 0;
      const accountReferences = (options.accountReferences || []).filter(Boolean);
      if (options.windowStart && accountReferences.length) {
        const incomingIds = transactions.map((row) => row.provider_id).filter(Boolean);
        const removed = await client.query(
          `DELETE FROM transactions t
            USING transaction_provider_details pd
           WHERE pd.transaction_id = t.id AND pd.user_id = $1 AND t.user_id = $1
             AND t.basiq_id LIKE $5
             AND t.status = 'posted' AND t.post_date >= $2::date
             AND pd.account_reference = ANY($3::text[])
             AND NOT (t.basiq_id = ANY($4::text[]))`,
          [userId, options.windowStart, accountReferences, incomingIds, likePrefix]
        );
        staleRemoved = removed.rowCount;
      }
      await client.query('COMMIT');
      return { saved, stale_removed: staleRemoved };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function getLastImport(userId) {
    const { rows } = await pool.query(
      `SELECT status, summary, completed_at FROM import_runs
        WHERE user_id = $1 AND provider = $2 ORDER BY created_at DESC LIMIT 1`,
      [userId, providerId]
    );
    return rows[0] || null;
  }

  return { replaceAccounts, upsertTransactions, getLastImport };
}

module.exports = { createStore };
