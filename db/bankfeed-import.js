'use strict';

// Persistence for the bank-feed providers. Writes only to rows that carry the
// provider's own reference prefix, always filtered by user_id: linked_accounts,
// transactions, and the account tables net worth and the score read.

const pool = require('./pool');
const { applyRulesToNewTransactions } = require('./transactions');
const facts = require('./transaction-facts');
const { safeError } = require('../lib/safe-log');
const { assetRow } = require('../lib/bankfeed-balances');
const { PROVIDER_MIRROR_TABLES } = require('../lib/account-preferences');
const { reapplyAccountPreferences } = require('./account-preferences');

// Rows per multi-row statement. The columns travel as arrays, so this bounds
// the size of one statement, not its parameter count.
const UPSERT_CHUNK_ROWS = 1000;

// Far more payments than anyone has set up, so a faulty answer can't fill the table.
const MAX_PLAN_ROWS = 500;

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

// What a later import may overwrite. The rest stays as the member set it.
const BANK_COLUMNS = {
  cash_accounts: ['label', 'account_ending', 'institution', 'account_type', 'currency', 'balance'],
  debts: ['label', 'account_ending', 'institution', 'kind', 'balance'],
  super_accounts: ['label', 'fund_name', 'balance'],
  investments: ['name', 'kind', 'currency', 'value'],
};

/**
 * Copies the bank's balances into the account tables. Rows are updated in place,
 * so ids that goals and closures point to stay the same, and accounts that are
 * no longer shared are removed.
 */
async function mirrorBalances(client, userId, likePrefix, accounts) {
  const rows = accounts.map(assetRow).filter(Boolean);
  for (const table of PROVIDER_MIRROR_TABLES) {
    const own = rows.filter((entry) => entry.table === table).map((entry) => entry.row);
    await client.query(
      `DELETE FROM ${table}
        WHERE user_id = $1 AND source = 'connected' AND account_reference LIKE $2
          AND NOT (account_reference = ANY($3::text[]))`,
      [userId, likePrefix, own.map((row) => row.account_reference)]
    );
    const columns = BANK_COLUMNS[table];
    for (const row of own) {
      const { rowCount } = await client.query(
        `INSERT INTO ${table} AS saved (user_id, source, account_reference, include_in_net_worth, ${columns.join(', ')})
         VALUES ($1, 'connected', $2, $3, ${columns.map((_, index) => `$${index + 4}`).join(', ')})
         ON CONFLICT (account_reference) WHERE account_reference IS NOT NULL DO UPDATE
           SET ${columns.map((name) => `${name} = EXCLUDED.${name}`).join(', ')}, updated_at = NOW()
         WHERE saved.user_id = EXCLUDED.user_id`,
        [userId, row.account_reference, row.include_in_net_worth, ...columns.map((name) => row[name])]
      );
      // Never leave a balance out silently, and never touch another member's row.
      if (!rowCount) throw new Error('A bank account reference belongs to another member');
    }
  }
  await reapplyAccountPreferences(client, userId);
}

function createStore(providerId) {
  const likePrefix = `${providerId}:%`;

  // Holds the connection the import read with until this write commits.
  // Disconnecting deletes that row first and the data second, so an import still
  // running then either finishes before the clean-up or stops here. The id
  // matters: connecting again makes a new row, which an old import must not use.
  async function requireConnection(client, userId, connectionId) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM provider_connections WHERE id = $3 AND user_id = $1 AND provider = $2 FOR SHARE',
      [userId, providerId, connectionId ?? null]
    );
    if (!rowCount) throw new Error(`No ${providerId} provider connection`);
  }

  async function replaceAccounts(userId, accounts, { connectionId } = {}) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await requireConnection(client, userId, connectionId);
      await facts.lockFacts(client, userId);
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
      await mirrorBalances(client, userId, likePrefix, accounts);
      await facts.refreshFacts(client, userId);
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
      await requireConnection(client, userId, options.connectionId);
      await facts.lockFacts(client, userId);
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
      await facts.refreshFacts(client, userId);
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

  /**
   * Replaces what the bank says is set up to leave the member's accounts, by
   * kind: { scheduled, direct_debit }. A kind that is null couldn't be read, so
   * its saved rows stay. Only accounts in `accountReferences` (those still
   * shared) keep any.
   */
  async function replacePaymentPlans(userId, plans, { connectionId, accountReferences = [] } = {}) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await requireConnection(client, userId, connectionId);
      await client.query(
        'DELETE FROM bank_payment_plans WHERE user_id = $1 AND provider = $2 AND NOT (account_reference = ANY($3::text[]))',
        [userId, providerId, accountReferences]
      );
      for (const [kind, list] of Object.entries(plans)) {
        if (!list) continue;
        const rows = list.filter((row) => accountReferences.includes(row.account_reference)).slice(0, MAX_PLAN_ROWS);
        await client.query('DELETE FROM bank_payment_plans WHERE user_id = $1 AND provider = $2 AND kind = $3', [userId, providerId, kind]);
        await client.query(
          `INSERT INTO bank_payment_plans
             (user_id, provider, kind, account_reference, name, amount, currency, next_date, last_date, final_date, frequency, skip_next)
           SELECT $1, $2, $3, account_reference, name, amount, currency, next_date, last_date, final_date, frequency, skip_next
             FROM jsonb_to_recordset($4::jsonb) AS plan(account_reference text, name text, amount numeric, currency text,
               next_date date, last_date date, final_date date, frequency text, skip_next boolean)`,
          [userId, providerId, kind, JSON.stringify(rows)]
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

  async function getLastImport(userId) {
    const { rows } = await pool.query(
      // A server that stops during the last attempt leaves the run marked as
      // running for good. Its job says whether anything is still coming.
      `SELECT CASE WHEN run.status IN ('queued','running','retrying') AND job.status IS DISTINCT FROM 'queued'
                    AND job.status IS DISTINCT FROM 'running' THEN 'dead' ELSE run.status END AS status,
              run.summary, run.completed_at
         FROM import_runs run
         LEFT JOIN background_jobs job ON job.id = run.background_job_id AND job.user_id = run.user_id
        WHERE run.user_id = $1 AND run.provider = $2 ORDER BY run.created_at DESC, run.id DESC LIMIT 1`,
      [userId, providerId]
    );
    return rows[0] || null;
  }

  /** How many accounts each bank shares, biggest first. */
  async function listBanks(userId) {
    const { rows } = await pool.query(
      `SELECT institution_name AS name, COUNT(*)::int AS accounts FROM linked_accounts
        WHERE user_id = $1 AND account_reference LIKE $2
        GROUP BY institution_name ORDER BY accounts DESC, name`,
      [userId, likePrefix]
    );
    return rows;
  }

  /**
   * Removes the connection and everything it brought in: accounts, balances,
   * their daily history, scheduled payments and direct debits, transactions (with their categories, notes and splits)
   * and saved choices. All or nothing, so a member can try again if it fails.
   * The connection goes first, which stops a running import (requireConnection).
   * Daily net worth totals stay: they belong to the member, not to one bank.
   */
  async function removeConnection(userId) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM provider_connections WHERE user_id = $1 AND provider = $2', [userId, providerId]);
      await facts.lockFacts(client, userId);
      await client.query('DELETE FROM transactions WHERE user_id = $1 AND basiq_id LIKE $2', [userId, likePrefix]);
      for (const table of ['linked_accounts', ...PROVIDER_MIRROR_TABLES, 'account_reconciliations', 'bank_payment_plans']) {
        await client.query(`DELETE FROM ${table} WHERE user_id = $1 AND account_reference LIKE $2`, [userId, likePrefix]);
      }
      for (const table of ['account_preferences', 'account_closures', 'account_spending_exclusions', 'account_net_worth_snapshots']) {
        await client.query(`DELETE FROM ${table} WHERE user_id = $1 AND account_key LIKE $2`, [userId, likePrefix]);
      }
      await facts.refreshFacts(client, userId);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return { replaceAccounts, upsertTransactions, replacePaymentPlans, getLastImport, listBanks, removeConnection };
}

module.exports = { createStore };
