'use strict';

// Connected share accounts (SnapTrade). Each holding is an investments row with
// its exact prices in invest_manual_holdings, like one entered by hand, so the
// Investments pages, net worth and the score read both the same way. Only rows
// with source 'connected' and a snaptrade: reference are written or removed,
// always filtered by user_id.

const pool = require('./pool');
const { createStore } = require('./bankfeed-import');
const { forgetProviderUser } = require('./provider-connections');
const { reapplyAccountPreferences } = require('./account-preferences');
const { PROVIDER } = require('../lib/share-accounts');

const LIKE_PREFIX = `${PROVIDER}:%`;
const { getLastImport, removeConnection: removeRows } = createStore(PROVIDER);

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Runs `work` unless this member is already connecting or disconnecting, on any
 * server; then it returns null. Two at once could make a second SnapTrade user
 * whose id is lost, with the member's broker login still in it.
 */
function withMemberLock(userId, work) {
  return transaction(async (client) => {
    const { rows } = await client.query(`SELECT pg_try_advisory_xact_lock(hashtextextended('share-accounts:' || $1::text, 0)) AS mine`, [userId]);
    return rows[0].mine ? work() : null;
  });
}

/**
 * Makes the member's connected holdings and cash exactly these. Rows are
 * updated in place, so a name the member gave one, a choice to hide it and its
 * daily history stay with it. Holdings in `unpriced` keep what was last saved;
 * returns how many had something: { kept }. An account's cash row stays at $0
 * once it exists, because goals and tagged transactions point to it.
 */
async function replaceHoldings(userId, { holdings, cash, unpriced = [] }, { connectionId }) {
  return transaction(async (client) => {
    // Held until this commits. Disconnecting deletes this row first and the
    // holdings second, so a late import can't bring them back.
    const held = await client.query(
      'SELECT 1 FROM provider_connections WHERE id = $3 AND user_id = $1 AND provider = $2 FOR SHARE',
      [userId, PROVIDER, connectionId]
    );
    if (!held.rowCount) throw new Error(`No ${PROVIDER} provider connection`);

    const referencesOf = (rows) => rows.map((row) => row.account_reference);
    for (const [table, keep] of [['investments', [...referencesOf(holdings), ...unpriced]], ['cash_accounts', referencesOf(cash)]]) {
      await client.query(
        `DELETE FROM ${table} WHERE user_id = $1 AND source = 'connected' AND account_reference LIKE $2 AND NOT (account_reference = ANY($3::text[]))`,
        [userId, LIKE_PREFIX, keep]
      );
    }
    const saved = await client.query(
      `INSERT INTO investments AS saved (user_id, source, account_reference, name, kind, ticker, units, value, cost_basis, currency)
       SELECT $1, 'connected', account_reference, name, kind, symbol, units, value, cost_basis, 'AUD'
         FROM jsonb_to_recordset($2::jsonb) AS h(account_reference text, name text, kind text, symbol text, units numeric, value bigint, cost_basis bigint)
       ON CONFLICT (account_reference) WHERE account_reference IS NOT NULL DO UPDATE
         SET name = EXCLUDED.name, kind = EXCLUDED.kind, ticker = EXCLUDED.ticker, units = EXCLUDED.units,
             value = EXCLUDED.value, cost_basis = EXCLUDED.cost_basis, currency = EXCLUDED.currency, updated_at = NOW()
       WHERE saved.user_id = EXCLUDED.user_id`,
      [userId, JSON.stringify(holdings)]
    );
    await client.query(
      `UPDATE cash_accounts SET balance = 0, updated_at = NOW()
        WHERE user_id = $1 AND source = 'connected' AND account_reference = ANY($2::text[])`,
      [userId, referencesOf(cash.filter((row) => row.balance === 0))]
    );
    const filled = cash.filter((row) => row.balance !== 0);
    const savedCash = await client.query(
      `INSERT INTO cash_accounts AS saved (user_id, source, account_reference, label, institution, account_type, currency, balance)
       SELECT $1, 'connected', account_reference, label, institution, 'transaction', 'AUD', balance
         FROM jsonb_to_recordset($2::jsonb) AS c(account_reference text, label text, institution text, balance bigint)
       ON CONFLICT (account_reference) WHERE account_reference IS NOT NULL DO UPDATE
         SET label = EXCLUDED.label, institution = EXCLUDED.institution, balance = EXCLUDED.balance, updated_at = NOW()
       WHERE saved.user_id = EXCLUDED.user_id`,
      [userId, JSON.stringify(filled)]
    );
    // Never leave one out silently, and never touch another member's row.
    if (saved.rowCount !== holdings.length || savedCash.rowCount !== filled.length) {
      throw new Error('A share account reference belongs to another member');
    }
    await client.query(
      `INSERT INTO invest_manual_holdings AS detail (investment_id, user_id, symbol, exchange, account_name, unit_cost, last_price, last_price_at)
       SELECT i.id, $1, h.symbol, h.exchange, h.account_name, h.unit_cost, h.unit_price, NOW()
         FROM jsonb_to_recordset($2::jsonb) AS h(account_reference text, symbol text, exchange text, account_name text, unit_cost numeric, unit_price numeric)
         JOIN investments i ON i.account_reference = h.account_reference AND i.user_id = $1
       ON CONFLICT (investment_id) DO UPDATE
         SET symbol = EXCLUDED.symbol, exchange = EXCLUDED.exchange, account_name = EXCLUDED.account_name, unit_cost = EXCLUDED.unit_cost,
             last_price = EXCLUDED.last_price, last_price_at = NOW(), updated_at = NOW()
       WHERE detail.user_id = EXCLUDED.user_id`,
      [userId, JSON.stringify(holdings)]
    );
    await reapplyAccountPreferences(client, userId);
    const { rows } = await client.query(
      `SELECT COUNT(*)::int AS kept FROM investments WHERE user_id = $1 AND source = 'connected' AND account_reference = ANY($2::text[])`,
      [userId, unpriced]
    );
    return { kept: rows[0].kept };
  });
}

/** After SnapTrade has deleted the member: everything the connection brought in, and the id they had there. */
async function removeConnection(userId) {
  await removeRows(userId);
  await forgetProviderUser(userId, PROVIDER);
}

/** Holdings entered by hand with the same ticker as a connected one: they may count twice. */
async function listDuplicates(userId) {
  const { rows } = await pool.query(
    `SELECT mine.id, mine.name, UPPER(mine.ticker) AS symbol, mine.value, MIN(detail.account_name) AS broker
       FROM investments mine
       JOIN investments theirs ON theirs.user_id = $1 AND theirs.source = 'connected' AND theirs.account_reference LIKE $2
        AND UPPER(theirs.ticker) = UPPER(mine.ticker) AND (theirs.kind = 'crypto') = (COALESCE(mine.kind, '') = 'crypto')
       JOIN invest_manual_holdings detail ON detail.investment_id = theirs.id AND detail.user_id = $1
      WHERE mine.user_id = $1 AND COALESCE(mine.source, 'manual') = 'manual' AND mine.include_in_net_worth IS NOT FALSE
      GROUP BY mine.id ORDER BY mine.value DESC, mine.id LIMIT 20`,
    [userId, LIKE_PREFIX]
  );
  return rows.map((row) => ({ id: String(row.id), name: row.name, symbol: row.symbol, value: Number(row.value), broker: row.broker }));
}

module.exports = { withMemberLock, replaceHoldings, listDuplicates, getLastImport, removeConnection };
