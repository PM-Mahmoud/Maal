'use strict';
// db/transaction-facts.js — stores what the app works out about each
// transaction (services/transaction-facts.js), so a page reads it instead of
// working it out again.
//
// Whatever changes a transaction or a debt, or deletes a cash account (which
// unlinks what was typed into it), calls refreshFacts() before its COMMIT, so the
// facts are never behind what they describe. Reads go through withFacts(). When
// facts are missing (a new release changed the rules, or a script wrote rows) or
// the debts have changed, it works them out first.

const pool = require('./pool');
const { sharedRead } = require('../lib/shared-reads');
const { safeError } = require('../lib/safe-log');
const { onDebtSql } = require('../lib/account-settings');
const { FACT_RULES, transactionFacts } = require('../services/transaction-facts');

// The account a transaction belongs to: pd and ma are its rows in
// transaction_provider_details and transaction_manual_accounts.
const ACCOUNT_REF_SQL = "COALESCE(pd.account_reference, ma.cash_account_reference, 'cash:' || ma.cash_account_id::text)";
const ACCOUNT_JOINS_SQL = `LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id AND pd.user_id = $1
       LEFT JOIN transaction_manual_accounts ma ON ma.transaction_id = t.id AND ma.user_id = $1`;

// What is kept of the transaction itself beside its facts, so a page that adds
// up spending reads one table.
const LEDGER_SQL = { day: 't.post_date', amount: 't.amount', account_key: ACCOUNT_REF_SQL, pending: "t.status IS NOT DISTINCT FROM 'pending'" };
// Everything about a transaction that its row here depends on.
const INPUTS_SQL = `hashtextextended(ROW(t.description, ${Object.values(LEDGER_SQL).join(', ')})::text, 0)`;
// The other side of the move, found by its id alone. With the owner in the same
// condition, a member whose first import the database has no statistics for yet
// gets all their transactions read once per transaction: 4 s at 5,000.
const PAIR_JOIN_SQL = `LEFT JOIN LATERAL (SELECT other.id, other.post_date, other.user_id FROM transactions other
                                            WHERE other.id = f.pair_id OFFSET 0) pair ON pair.user_id = $1`;
// Money paid onto one of these is a repayment.
const DEBTS_SQL = `(SELECT md5(coalesce(string_agg(ROW(account_reference, kind, label)::text, ',' ORDER BY id), ''))
                      FROM debts WHERE user_id = $1 AND account_reference IS NOT NULL)`;

// A refund can come this long after its payment (services/transaction-relationships.js).
const LOOK_BACK_DAYS = 90;

const COLUMNS = ['relationship', 'confidence', 'pair_id', 'loan_payment', 'merchant_key', 'auto_group', 'auto_category', 'inputs'];
const same = (fact, row) => COLUMNS.every((name) => String(fact[name] ?? '') === String(row[`old_${name}`] ?? ''));

/**
 * Makes one member's refreshes take turns. Call it before the first write of the
 * database transaction that refreshFacts() ends: taken after, two writes could
 * each wait for the other.
 */
async function lockFacts(client, userId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('facts of'), hashtext($1::text))", [userId]);
}

/**
 * Makes the database count its tables again when the member has grown by more
 * than a tenth since it last did, or it would plan their reads for a few rows.
 * counted is how many the member had then; removing some lowers it, so a bank
 * connected again is new once more.
 */
async function countMember(client, userId) {
  const { rows: [{ total, before }] } = await client.query(
    `SELECT (SELECT count(*)::int FROM transactions WHERE user_id = $1) AS total,
            (SELECT transactions FROM transaction_fact_state WHERE user_id = $1) AS before`,
    [userId]
  );
  const grown = total - (before || 0) > 200 + total / 10;
  const counted = grown ? total : Math.min(before || 0, total);
  if (grown) await client.query('SELECT hellomaal_count_transactions()');
  if (before !== null && counted !== before) {
    await client.query('UPDATE transaction_fact_state SET transactions = $2 WHERE user_id = $1', [userId, counted]);
  }
  return { counted, grown };
}

/**
 * Brings the member's facts up to date inside the caller's database transaction,
 * which has called lockFacts().
 *
 * Matching runs forward in time and only looks back 90 days, so a change can't
 * alter a pair that was complete before it. Only the days from the first change
 * on are matched again, which gives the same answer as matching everything.
 */
async function refreshFacts(client, userId) {
  const { counted, grown } = await countMember(client, userId);
  const { rows: [{ all, debts, changed, since }] } = await client.query(
    `WITH now AS (SELECT ${DEBTS_SQL} AS debts),
          changed AS (
            SELECT LEAST(t.post_date, pair.post_date) AS day
              FROM transactions t
              ${ACCOUNT_JOINS_SQL}
              LEFT JOIN transaction_facts f ON f.transaction_id = t.id AND f.user_id = $1
              ${PAIR_JOIN_SQL}
             WHERE t.user_id = $1
               AND (f.inputs IS DISTINCT FROM ${INPUTS_SQL} OR (f.pair_id IS NOT NULL AND pair.id IS NULL)))
     SELECT now.debts,
            NOT EXISTS (SELECT 1 FROM transaction_fact_state s
                         WHERE s.user_id = $1 AND s.rules = $2 AND s.debts = now.debts) AS all,
            (SELECT count(*)::int FROM changed) AS changed,
            (SELECT coalesce(min(day), 'infinity')::text FROM changed) AS since
       FROM now`,
    [userId, FACT_RULES]
  );
  if (!all && !changed) return 0;
  const { rows } = await client.query(
    `SELECT t.id, t.description, t.amount, t.post_date, ${ACCOUNT_REF_SQL} AS account_reference,
            ${INPUTS_SQL} AS inputs, ${onDebtSql(ACCOUNT_REF_SQL)} AS on_debt,
            debt.kind AS debt_kind, debt.label AS debt_label,
            coalesce(t.post_date < $2::date AND pair.post_date < $2::date, FALSE) AS settled,
            ${COLUMNS.map((name) => `f.${name} AS old_${name}`).join(', ')}
       FROM transactions t
       ${ACCOUNT_JOINS_SQL}
       LEFT JOIN debts debt ON debt.user_id = $1 AND debt.account_reference = pd.account_reference
       LEFT JOIN transaction_facts f ON f.transaction_id = t.id AND f.user_id = $1
       ${PAIR_JOIN_SQL}
      WHERE t.user_id = $1
        AND (t.post_date >= $2::date - ${LOOK_BACK_DAYS}
             OR (t.post_date IS NULL AND ($3 OR f.inputs IS DISTINCT FROM ${INPUTS_SQL})))`,
    [userId, all ? '-infinity' : since, all]
  );
  const before = new Map(rows.map((row) => [row.id, row]));
  const facts = transactionFacts(rows).filter((fact) => !same(fact, before.get(fact.transaction_id)));
  if (facts.length) {
    const column = (name) => facts.map((fact) => fact[name]);
    await client.query(
      `INSERT INTO transaction_facts (user_id, transaction_id, ${[...COLUMNS, ...Object.keys(LEDGER_SQL)].join(', ')})
       SELECT $1, fact.*, ${Object.values(LEDGER_SQL).join(', ')}
         FROM UNNEST($2::bigint[], $3::text[], $4::real[], $5::bigint[], $6::boolean[], $7::text[], $8::text[], $9::text[], $10::bigint[]) AS fact(id)
         JOIN transactions t ON t.id = fact.id AND t.user_id = $1
         ${ACCOUNT_JOINS_SQL}
       ON CONFLICT (transaction_id) DO UPDATE SET ${[...COLUMNS, ...Object.keys(LEDGER_SQL)].map((name) => `${name} = EXCLUDED.${name}`).join(', ')}`,
      [userId, column('transaction_id'), ...COLUMNS.map(column)]
    );
  }
  if (grown && facts.length) await client.query('SELECT hellomaal_count_transactions()');
  if (all) {
    await client.query(
      `INSERT INTO transaction_fact_state (user_id, rules, debts, transactions) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET rules = EXCLUDED.rules, debts = EXCLUDED.debts, transactions = EXCLUDED.transactions`,
      [userId, FACT_RULES, debts, counted]
    );
  }
  return facts.length;
}

/** Runs a write and the refresh that follows from it as one database transaction. */
async function writeWithFacts(userId, write) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await lockFacts(client, userId);
    const result = await write(client);
    await refreshFacts(client, userId);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

/** refreshFacts() in a database transaction of its own. */
const refreshFactsNow = (userId) => writeWithFacts(userId, async () => {});

// Facts go with their transaction, so as many of each means none is missing.
// True when the facts had to be worked out first, so a read that ran beside the
// check has to run again.
const ensureFacts = sharedRead('transactionFacts', async (userId) => {
  const { rows: [{ ready }] } = await pool.query(
    `SELECT (SELECT count(*) FROM transactions t WHERE t.user_id = $1) = (SELECT count(*) FROM transaction_facts f WHERE f.user_id = $1)
        AND (EXISTS (SELECT 1 FROM transaction_fact_state s
                      WHERE s.user_id = $1 AND s.rules = $2 AND s.debts = ${DEBTS_SQL})
             OR NOT EXISTS (SELECT 1 FROM transactions WHERE user_id = $1)) AS ready`,
    [userId, FACT_RULES]
  );
  if (ready) return false;
  await refreshFactsNow(userId);
  return true;
});

/** read(), which uses the stored facts, with facts that are up to date. */
async function withFacts(userId, read) {
  const [refreshed, result] = await Promise.all([ensureFacts(userId), read()]);
  return refreshed ? read() : result;
}

/** Fills in the facts of every member who has none for this release's rules. */
async function backfillFacts() {
  const { rows } = await pool.query(
    `SELECT DISTINCT t.user_id FROM transactions t
      WHERE NOT EXISTS (SELECT 1 FROM transaction_fact_state s WHERE s.user_id = t.user_id AND s.rules = $1)
      ORDER BY t.user_id`,
    [FACT_RULES]
  );
  for (const { user_id: userId } of rows) {
    try {
      await refreshFactsNow(userId);
    } catch (error) {
      // Their next read tries again.
      console.error('Transaction facts backfill failed for a member:', safeError(error));
    }
  }
  return rows.length;
}

module.exports = {
  ACCOUNT_REF_SQL, ACCOUNT_JOINS_SQL,
  lockFacts, refreshFacts, refreshFactsNow, writeWithFacts, withFacts, backfillFacts,
};
