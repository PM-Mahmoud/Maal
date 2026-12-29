'use strict';
// services/recurring.js: a member's bills, subscriptions and regular income, as
// Spending > Recurring shows them. Read by that page and by HelloMaal AI.
// Every query is scoped to the given user. Merge maths: shared/recurring.mjs.

const { safeError } = require('../lib/safe-log');

async function loadRecurring(userId) {
  const txnDb = require('../db/transactions');
  const { detectRecurringTransactions } = require('./transaction-rules');
  const recurringDb = require('../db/recurring-items');
  const manual = recurringDb.listRecurringItems(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      // Manual items are additive: still return detected rows, but flag it.
      console.error('[recurring] manual items error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  // HEL-191 cancellations are additive in the same way.
  const cancels = recurringDb.listCancellations(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      console.error('[recurring] cancellations error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  const rows = await txnDb.getTransactionsWithCategory(userId, 2000, { spendingOnly: true });
  const ordinaryRows = await txnDb.withRelationships(userId, rows);
  const { getEffectivePayments } = require('../db/transaction-detail');
  const detected = detectRecurringTransactions(await getEffectivePayments(userId, ordinaryRows));
  const { mergeRecurring, applyCancellations } = await import('../shared/recurring.mjs');
  const [{ rows: manualRows, failed: manualFailed }, { rows: cancelRows, failed: cancelFailed }] = await Promise.all([manual, cancels]);
  // Cancelled items leave `recurring` (so they stop counting in upcoming
  // bills) unless a charge came back after the cancel day.
  const { active: recurring, cancelled } = applyCancellations(mergeRecurring(detected, manualRows), cancelRows, detected);
  return { recurring, cancelled, incomplete: manualFailed || cancelFailed };
}

module.exports = { loadRecurring };
