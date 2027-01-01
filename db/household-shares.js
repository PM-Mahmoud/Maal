'use strict';
// db/household-shares.js: which accounts a member shows their household (HEL-406).
// Rules are in lib/household-shares.js. Every read checks that the viewer is an
// active member now, and that each account still belongs to the active member
// who shared it.
const pool = require('./pool');
const { ACCOUNT_TABLES, isShareable } = require('../lib/household-shares');

const isActiveMember = async (db, householdId, userId) => (await db.query(
  "SELECT 1 FROM household_members WHERE household_id = $1 AND user_id = $2 AND status = 'active'",
  [householdId, userId]
)).rows.length === 1;

/** Shared accounts in the household with their live rows, or null for a non-member. */
async function listShared(householdId, viewerId) {
  if (!await isActiveMember(pool, householdId, viewerId)) return null;
  const accounts = Object.keys(ACCOUNT_TABLES).map((table) =>
    `SELECT to_jsonb(t) AS account FROM ${table} t
      WHERE s.account_table = '${table}' AND t.id = s.account_id AND t.user_id = s.user_id`).join(' UNION ALL ');
  return (await pool.query(
    `SELECT s.id, s.user_id, u.name, s.account_table, s.account_id, s.same_as_account, a.account
       FROM household_members viewer
       JOIN household_account_shares s ON s.household_id = viewer.household_id
       JOIN household_members sharer
         ON sharer.household_id = s.household_id AND sharer.user_id = s.user_id AND sharer.status = 'active'
       JOIN users u ON u.id = s.user_id
      CROSS JOIN LATERAL (${accounts}) a
      WHERE viewer.household_id = $1 AND viewer.user_id = $2 AND viewer.status = 'active'
      ORDER BY s.created_at, s.id`,
    [householdId, viewerId]
  )).rows;
}

/** The member's own sharing choices in a household, or null for a non-member. */
async function listOwnShares(householdId, userId) {
  if (!await isActiveMember(pool, householdId, userId)) return null;
  return (await pool.query(
    `SELECT mine.id, mine.account_table, mine.account_id, mine.level, theirs.id AS same_as
       FROM household_account_shares mine
       LEFT JOIN household_account_shares theirs
         ON theirs.household_id = mine.household_id AND theirs.account_table = mine.account_table
        AND theirs.account_id = mine.same_as_account
      WHERE mine.household_id = $1 AND mine.user_id = $2`,
    [householdId, userId]
  )).rows;
}

/**
 * Save one choice. Returns 'saved', 'private', 'not_found' (no such household or
 * account of theirs), 'connected' (a bank's or broker's account) or 'bad_joint'.
 */
async function setShare(householdId, userId, { table, accountId, level, sameAs }) {
  if (!Object.hasOwn(ACCOUNT_TABLES, table)) throw new Error('Unsupported account table');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // One change at a time in a household, so two people can't each point at the other's.
    await client.query('SELECT id FROM households WHERE id = $1 FOR UPDATE', [householdId]);
    const result = await save(client);
    await client.query(['saved', 'private'].includes(result) ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  async function save(db) {
    if (!await isActiveMember(db, householdId, userId)) return 'not_found';
    const account = (await db.query(
      `SELECT to_jsonb(t) AS account FROM ${table} t WHERE t.id = $1 AND t.user_id = $2`, [accountId, userId]
    )).rows[0]?.account;
    if (!account) return 'not_found';
    if (level === 'private') {
      await db.query(
        `DELETE FROM household_account_shares
          WHERE household_id = $1 AND user_id = $2 AND account_table = $3 AND account_id = $4`,
        [householdId, userId, table, accountId]
      );
      return 'private';
    }
    if (!isShareable(account)) return 'connected';
    let sameAsAccount = null;
    if (sameAs !== null) {
      // The other person's account of the same kind. Pairs are one to one and
      // never chain: it can't be matched already, and nobody may point at this one.
      const { rows } = await db.query(
        `SELECT theirs.account_id FROM household_account_shares theirs
          WHERE theirs.id = $5 AND theirs.household_id = $1 AND theirs.user_id <> $2
            AND theirs.account_table = $3 AND theirs.same_as_account IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM household_account_shares pair
               WHERE pair.household_id = $1 AND pair.account_table = $3
                 AND (pair.same_as_account = $4 OR (pair.same_as_account = theirs.account_id AND pair.account_id <> $4)))`,
        [householdId, userId, table, accountId, sameAs]
      );
      if (!rows.length) return 'bad_joint';
      sameAsAccount = rows[0].account_id;
    }
    await db.query(
      `INSERT INTO household_account_shares (household_id, user_id, account_table, account_id, level, same_as_account)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (household_id, account_table, account_id) DO UPDATE SET
         level = EXCLUDED.level, same_as_account = EXCLUDED.same_as_account, updated_at = NOW()
         WHERE household_account_shares.user_id = EXCLUDED.user_id`,
      [householdId, userId, table, accountId, level, sameAsAccount]
    );
    return 'saved';
  }
}

/**
 * SQL for the people who pay for the households a member was invited into (the
 * first person in each) and their plans, as JSON for familyAccess() in
 * lib/membership.js. `userId` is an SQL expression.
 */
const payersSql = (userId) => `(
  SELECT json_agg(json_build_object('id', payer.user_id, 'email', p.email, 'plan', p.plan)
           ORDER BY me.joined_at, me.household_id)
    FROM household_members me
    JOIN household_members payer
      ON payer.household_id = me.household_id AND payer.role = 'owner' AND payer.status = 'active'
    JOIN users p ON p.id = payer.user_id
   WHERE me.user_id = ${userId} AND me.role = 'member' AND me.status = 'active')`;

async function listPayers(userId) {
  return (await pool.query(`SELECT ${payersSql('$1')} AS payers`, [userId])).rows[0]?.payers || [];
}

module.exports = { listShared, listOwnShares, setShare, listPayers, payersSql };
