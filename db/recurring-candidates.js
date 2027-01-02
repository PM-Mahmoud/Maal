'use strict';
// db/recurring-candidates.js — the payments that could be a regular bill or pay.
//
// services/transaction-rules.js detectRecurringTransactions decides what is
// regular: at least 3 payments to one merchant, in one direction, whose amounts
// stay within 35% of their average, together or in one account. Two thirds of
// the gaps between them must be 5 days or more, so the whole run spans at least
// 3.35 days a gap. Most merchants fail on those, so the database drops them here
// and sends the rest. The limits are a little wider than the real ones: this
// never decides.

/**
 * A query for the rows of `source` whose merchant has a group that could be
 * regular; the caller adds the ORDER BY, which settles payments of one day.
 * `source` is a query giving id, post_date, pending,
 * merchant_key, account_reference and two more columns: `moved` (true for a
 * move that is not a bill) and `paid`, the amount the member sees (null when
 * hidden). Every row of such a merchant comes back, as the two kinds and the
 * pending ones matter to the callers too.
 *
 * `columns` are read for those rows alone: from `t`, the transaction, or from
 * `joins`, which name the row `source`.
 */
function recurringCandidatesSql(source, { columns, joins }) {
  return `WITH source AS (${source}),
     part AS (
       SELECT merchant_key, paid > 0 AS inflow, count(*) AS payments,
              min(abs(paid)) AS least, max(abs(paid)) AS most, sum(abs(paid)) AS total,
              min(post_date) AS first, max(post_date) AS last
         FROM source
        WHERE merchant_key <> '' AND paid <> 0 AND NOT moved AND post_date IS NOT NULL AND NOT pending
        GROUP BY merchant_key, inflow, coalesce(account_reference, '')),
     regular AS (
       SELECT DISTINCT merchant_key FROM part
        GROUP BY merchant_key, inflow
       HAVING (sum(payments) >= 3 AND max(most) - min(least) <= 0.36 * sum(total) / sum(payments)
               AND max(last) - min(first) >= 3.3 * (sum(payments) - 1))
           OR bool_or(payments >= 3 AND most - least <= 0.36 * total / payments
                       AND last - first >= 3.3 * (payments - 1)))
     SELECT source.*, ${columns}
       FROM source JOIN regular USING (merchant_key)
       JOIN transactions t ON t.id = source.id
       ${joins}`;
}

module.exports = { recurringCandidatesSql };
