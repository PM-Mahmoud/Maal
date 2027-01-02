'use strict';
// db/transaction-rows.js — transactions as the website lists them: one long
// text per column, joined by the database and passed on as it is.
// shared/transaction-rows.mjs makes the rows again. What only some have (a
// move, a note, a split) is listed once by id, and nothing empty is sent.

const pool = require('./pool');
const facts = require('./transaction-facts');
const { getExtras } = require('./transaction-detail');
const { getFirstTransactionDay } = require('./reports');
const { spendingExclusionSql } = require('../lib/account-settings');
const { withSharedReads } = require('../lib/shared-reads');
const { LEARNED_SQL, CATEGORY_JOINS_SQL, GROUP_SQL, CATEGORY_SQL } = require('./spending-totals');

// A member with more than this in one range gets the newest and is told.
const MAX_ROWS = 20000;

// One letter for where a category came from, in the order the joins decide it.
const SOURCE_SQL = `CASE WHEN c.transaction_id IS NOT NULL THEN CASE c.source WHEN 'manual' THEN 'm' WHEN 'rule' THEN 'r' ELSE 's' END
                         WHEN l.merchant_key IS NOT NULL THEN 'l' WHEN f.auto_group IS NOT NULL THEN 'a' ELSE '-' END`;
// Aggregates over a sorted subquery read it in that order.
const list = (value) => `string_agg(${value}, E'\\n')`;

const NO_EXTRAS = { reviewed: false, note: null, merchant_name: null, description_override: null, reviewed_at: null, hidden: false };
/** What is set on some of these transactions, by id: { meta, tags, splits }. */
function extrasOf(ids, extras) {
  const only = (map, pick) => Object.fromEntries([...map].filter(([id]) => ids.has(id)).map(([id, value]) => [id, pick(value)]));
  return {
    meta: only(extras.meta, (meta) => Object.fromEntries(Object.entries(meta).filter(([name, value]) => value !== NO_EXTRAS[name]))),
    tags: only(extras.tags, (tags) => tags),
    splits: only(extras.splits, (splits) => splits),
  };
}

/**
 * The member's transactions from..to (YYYY-MM-DD, `to` optional), newest first,
 * as JSON text. `category` keeps those in one category group or with a split
 * part in it. `all` adds accounts left out of Spending and marks them. `latest`
 * keeps that many of the newest.
 *
 * The plan is kept for every range, so it must suit the longest. That is why the
 * limit is in the text, and the end of the range is not a plain comparison: with
 * either the database guesses a few rows, and looks up each row's joins alone.
 */
async function transactionRows(userId, { from, to = null, category = null, all = false, latest = null }) {
  const limit = Math.min(Math.trunc(Number(latest)) || MAX_ROWS, MAX_ROWS);
  const off = `coalesce(f.account_key = ANY (ARRAY(SELECT account_key FROM account_spending_exclusions WHERE user_id = $1)), FALSE)`;
  const [{ rows: [row] }, extras, firstDay] = await withSharedReads(() => Promise.all([
    facts.withFacts(userId, () => pool.query(
      `WITH learned AS (${LEARNED_SQL}),
       picked AS (
         SELECT t.id, f.day, coalesce(f.amount, 0) AS amount, t.description, t.status, f.account_key AS account,
                ${GROUP_SQL} AS category_group, ${CATEGORY_SQL} AS category, ${SOURCE_SQL} AS source,
                CASE WHEN c.transaction_id IS NULL THEN l.confidence END AS learned, f.relationship, f.confidence,
                t.basiq_id IS NULL AND pd.transaction_id IS NULL AS own, ${all ? off : 'FALSE'} AS excluded
           FROM transaction_facts f
           JOIN transactions t ON t.id = f.transaction_id
           LEFT JOIN transaction_provider_details pd ON pd.transaction_id = f.transaction_id AND pd.user_id = $1
           ${CATEGORY_JOINS_SQL}
          WHERE f.user_id = $1 AND f.day >= $2::date AND coalesce(f.day <= $3::date, TRUE)
            ${all ? '' : spendingExclusionSql('f.account_key')}
            ${category === null ? '' : `AND (${GROUP_SQL} = $4 OR f.transaction_id IN (SELECT transaction_id FROM transaction_splits WHERE user_id = $1 AND category_group = $4))`}
          ORDER BY f.day DESC, f.transaction_id DESC
          LIMIT ${limit + 1})
       SELECT ${list('id::text')} AS ids, ${list('(day - $2::date)::text')} AS days, ${list('amount::text')} AS amounts,
              json_agg(description)::text AS descriptions, ${list("coalesce(account, '')")} AS accounts,
              ${list("coalesce(category_group, '')")} AS groups, ${list("coalesce(category, '')")} AS categories,
              string_agg(source, '') AS sources, string_agg(own::int::text, '') AS own,
              json_object_agg(id, status) FILTER (WHERE status IS DISTINCT FROM 'posted') AS statuses,
              json_object_agg(id, learned) FILTER (WHERE learned IS NOT NULL) AS learned,
              json_object_agg(id, json_build_array(relationship, confidence)) FILTER (WHERE relationship IS NOT NULL) AS moves,
              json_object_agg(id, 1) FILTER (WHERE excluded) AS excluded
         FROM picked`,
      [userId, from, to, ...(category === null ? [] : [category])]
    )),
    getExtras(userId),
    getFirstTransactionDay(userId),
  ]));
  const { descriptions, ...columns } = row;
  const ids = columns.ids ? columns.ids.split('\n') : [];
  const rest = { from, first_day: firstDay, limit, ...columns, ...extrasOf(new Set(ids), extras) };
  // The descriptions are JSON already, so they are not read and written again.
  return `${JSON.stringify(rest).slice(0, -1)},"descriptions":${descriptions ?? '[]'}}`;
}

module.exports = { transactionRows };
