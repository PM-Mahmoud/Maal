'use strict';

// Additive persistence for the sandbox bank-feed providers. Writes only to
// linked_accounts / transactions rows that carry the provider's own reference
// prefix, always filtered by user_id.

const pool = require('./pool');
const { applyRulesToNewTransactions } = require('./transactions');
const { safeError } = require('../lib/safe-log');

// Rows per multi-row statement. The columns travel as arrays, so this bounds
// the size of one statement, not its parameter count.
const UPSERT_CHUNK_ROWS = 1000;

// A provider can send the same id twice in one import. One INSERT cannot update
// the same row twice, so keep the last, across the whole import and not per chunk.
function lastRowPerProviderId(transactions) {
  return [...new Map(transactions.map((row) => [row.provider_id, row])).values()];
}

// Expects each provider_id at most once. Returns the ids of the new rows.
async function upsertChunk(client, userId, chunk) {
  const column = (name) => chunk.map((row) => row[name]);
  // Ordered, so new rows get their ids in the order the provider sent them.
  const { rows: saved } = await client.query(
    `INSERT INTO transactions (user_id, basiq_id, description, amount, status, post_date)
     SELECT $1, incoming.provider_id, incoming.description, incoming.amount, incoming.status, incoming.post_date
       FROM UNNEST($2::text[], $3::text[], $4::numeric[], $5::text[], $6::date[]) WITH ORDINALITY
         AS incoming(provider_id, description, amount, status, post_date, position)
      ORDER BY incoming.position
     ON CONFLICT (user_id, basiq_id) WHERE basiq_id IS NOT NULL DO UPDATE
       SET description = EXCLUDED.description, amount = EXCLUDED.amount,
           status = EXCLUDED.status, post_date = EXCLUDED.post_date
     RETURNING id, basiq_id, (xmax = 0) AS inserted`,
    [userId, column('provider_id'), column('description'), column('amount'), column('status'), column('post_date')]
  );
  const accountReferences = new Map(chunk.map((row) => [row.provider_id, row.account_reference]));
  await client.query(
    `INSERT INTO transaction_provider_details
       (transaction_id, user_id, account_reference, observed_at)
     SELECT detail.transaction_id, $1, detail.account_reference, NOW()
       FROM UNNEST($2::bigint[], $3::text[]) AS detail(transaction_id, account_reference)
     ON CONFLICT (transaction_id) DO UPDATE
       SET account_reference = EXCLUDED.account_reference, observed_at = NOW()`,
    [userId, saved.map((row) => row.id), saved.map((row) => accountReferences.get(row.basiq_id))]
  );
  return saved.filter((row) => row.inserted).map((row) => row.id);
}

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
      const rows = lastRowPerProviderId(transactions);
      const newIds = [];
      for (let start = 0; start < rows.length; start += UPSERT_CHUNK_ROWS) {
        newIds.push(...await upsertChunk(client, userId, rows.slice(start, start + UPSERT_CHUNK_ROWS)));
      }
      let staleRemoved = 0;
      const accountReferences = (options.accountReferences || []).filter(Boolean);
      if (options.windowStart && accountReferences.length) {
        // An account can have a later start of its own (services/bankfeed-sync.js).
        const starts = accountReferences.map((ref) => options.accountWindowStarts?.[ref] || options.windowStart);
        const incomingIds = transactions.map((row) => row.provider_id).filter(Boolean);
        const removed = await client.query(
          `DELETE FROM transactions t
            USING transaction_provider_details pd,
                  UNNEST($2::date[], $3::text[]) AS complete(starts, account_reference)
           WHERE pd.transaction_id = t.id AND pd.user_id = $1 AND t.user_id = $1
             AND t.basiq_id LIKE $5
             AND t.status = 'posted' AND t.post_date >= complete.starts
             AND pd.account_reference = complete.account_reference
             AND NOT (t.basiq_id = ANY($4::text[]))`,
          [userId, starts, accountReferences, incomingIds, likePrefix]
        );
        staleRemoved = removed.rowCount;
      }
      await client.query('COMMIT');
      // The import has saved; a rules failure must not undo or fail it.
      try {
        await applyRulesToNewTransactions(userId, newIds);
      } catch (error) {
        console.error('Categorisation rules after bank import failed:', safeError(error));
      }
      return { saved: transactions.length, stale_removed: staleRemoved };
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
