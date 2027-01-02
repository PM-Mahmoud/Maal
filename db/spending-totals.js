'use strict';
// db/spending-totals.js — a member's spending added up in the database, for the
// pages that draw totals and not the transactions themselves.
//
// The answer keeps the shape the shared maths already reads: one "row" per
// category and day (or month, further back), worth the sum of its transactions.
// shared/spending-totals.mjs turns it into those rows. Everything the maths
// tests on a transaction (day, direction, category, own move) is part of the
// grouping, so a total of sums is the total of the transactions.

const pool = require('./pool');
const facts = require('./transaction-facts');
const { spendingExclusionSql } = require('../lib/account-settings');

// services/transaction-rules.js computeLearnedSuggestions: two corrections or
// more, and two thirds of them in agreement. So a merchant has one at most.
const LEARNED_SQL = `
  SELECT merchant_key, amount_direction, category_group, category, round(n / total, 4)::float8 AS confidence
    FROM (SELECT merchant_key, amount_direction, category_group, category, count(*) AS n,
                 sum(count(*)) OVER (PARTITION BY merchant_key, amount_direction) AS total
            FROM transaction_category_feedback
           WHERE user_id = $1 AND merchant_key <> ''
           GROUP BY merchant_key, amount_direction, category_group, category) votes
   WHERE n >= 2 AND n * 3 >= total * 2`;

// The member's own category or rule, else a learned one, else the automatic one.
const CATEGORY_JOINS_SQL = `
  LEFT JOIN transaction_categories c ON c.transaction_id = f.transaction_id AND c.user_id = $1 AND c.category_group <> ''
  LEFT JOIN learned l ON c.transaction_id IS NULL AND l.merchant_key = f.merchant_key
        AND l.amount_direction = CASE WHEN f.amount < 0 THEN 'debit' WHEN f.amount > 0 THEN 'credit' END`;
const GROUP_SQL = 'coalesce(c.category_group, l.category_group, f.auto_group)';
const CATEGORY_SQL = `CASE WHEN c.transaction_id IS NOT NULL THEN c.category
                           WHEN l.merchant_key IS NOT NULL THEN l.category ELSE f.auto_category END`;

/**
 * Totals of every transaction from `from` on, by day from `daily` on and by
 * month before it (both YYYY-MM-DD; without `daily` all by month). Hidden ones are left out and a split one
 * counts as its parts, as in shared/transaction-splits.mjs effectiveTransactions().
 */
async function spendingTotals(userId, { from, daily = null }) {
  const { rows } = await facts.withFacts(userId, () => pool.query(
    `WITH learned AS (${LEARNED_SQL}),
     part AS (
       SELECT f.day, f.relationship IS NOT NULL AS moved, m.hidden IS TRUE OR s.hidden IS TRUE AS hidden,
              CASE WHEN s.id IS NULL THEN f.amount WHEN f.amount < 0 THEN -s.amount ELSE s.amount END AS amount,
              CASE WHEN s.id IS NULL THEN ${GROUP_SQL} ELSE s.category_group END AS category_group,
              CASE WHEN s.id IS NULL THEN ${CATEGORY_SQL} ELSE s.category END AS category
         FROM transaction_facts f
         ${CATEGORY_JOINS_SQL}
         LEFT JOIN transaction_meta m ON m.transaction_id = f.transaction_id AND m.user_id = $1
         LEFT JOIN (SELECT id, transaction_id, amount, category_group, category, hidden,
                           count(*) OVER (PARTITION BY transaction_id) AS parts
                      FROM transaction_splits WHERE user_id = $1) s ON s.transaction_id = f.transaction_id AND s.parts > 1
        WHERE f.user_id = $1 AND f.day >= $2::date
          ${spendingExclusionSql('f.account_key')}),
     cell AS (
       SELECT category_group, category, moved, hidden, min(day) AS day, max(day) AS last,
              sum(round(amount * 100))::bigint AS cents
         FROM part
        GROUP BY category_group, category, moved, hidden, amount < 0,
                 CASE WHEN day >= $3::date THEN day ELSE date_trunc('month', day)::date END)
     SELECT category_group, category, moved, hidden, max(last)::text AS last,
            string_agg((day - $2::date)::text, ',' ORDER BY day, cents) AS days,
            string_agg(cents::text, ',' ORDER BY day, cents) AS cents
       FROM cell
      GROUP BY category_group, category, moved, hidden
      ORDER BY category_group, category, moved`,
    [userId, from, daily]
  ));
  const shown = rows.filter((row) => !row.hidden);
  return {
    from,
    // A member whose transactions are all hidden still has some.
    any: rows.length > 0,
    last: shown.reduce((last, row) => (last && last > row.last ? last : row.last), null),
    totals: shown.map((row) => [row.category_group, row.category, row.moved ? 1 : 0, row.days, row.cents]),
  };
}

module.exports = { spendingTotals, LEARNED_SQL, CATEGORY_JOINS_SQL, GROUP_SQL, CATEGORY_SQL };
