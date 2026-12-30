'use strict';
// services/member-reads.js — what the Home and Spending endpoints return for one
// member. Each endpoint in routes/api.js and GET /v1/home (services/home.js) call
// the same function, so they can't disagree. Every read filters by user_id in
// its own SQL.

const { safeError } = require('../lib/safe-log');

// Most rows one ?from= request returns (the same cap as the reports endpoint).
const MAX_TXN_ROWS = 20000;

/** GET /v1/score: today's score, recorded once a day, and its history. */
async function score(userId) {
  const { computeMaalScore } = require('../lib/maal-score');
  const { recordAndGetScoreSnapshots, getScoreSnapshots, shapeScoreSnapshotHistory } = require('../db/score-snapshots');

  // Same effective profile as the Financial health page (age from a saved
  // date of birth included), so Home and that page never disagree.
  const { effective: effectiveProfile } = await require('../services/financial-health').effectiveProfile(userId);
  const result = computeMaalScore(effectiveProfile);
  const lineage = require('../services/calculation-lineage')
    .recordScoreMetric(userId, result, effectiveProfile)
    .catch((e) => console.error('/api/v1/score lineage error:', safeError(e)));

  // Record today's score (upsert, at most one row/user/day) so the React
  // dashboard accrues a real daily history. Best-effort: recording or reading
  // history must never fail the live score. Only persist once the user has
  // actual data, so an empty profile doesn't seed a flat zero line.
  // One statement records and reads; if it fails, the history alone is tried.
  let rows = null;
  if (result.hasData) {
    try {
      rows = await recordAndGetScoreSnapshots(userId, result, 366);
    } catch (e) {
      console.error('/api/v1/score record error:', safeError(e));
    }
  }
  let history = [];
  try {
    history = shapeScoreSnapshotHistory(rows || await getScoreSnapshots(userId, 366));
  } catch (e) {
    console.error('/api/v1/score history error:', safeError(e));
  }
  await lineage;

  return { ok: true, ...result, history };
}

/** GET /v1/snapshots: daily net worth and its parts, oldest first. */
async function snapshots(userId, days) {
  const rows = require('../lib/snapshot-changes').explainSnapshotSeries(
    await require('../db/snapshots').getSnapshots(userId, days)
  );
  return rows.map((r) => ({
    date: r.snap_date,
    netWorth: Number(r.net_worth) || 0,
    assets: Number(r.assets_total) || 0,
    super: Number(r.super_balance) || 0,
    investments: Number(r.invest_balance) || 0,
    debts: Number(r.debts_total) || 0,
    cash: Number(r.cash_balance) || 0,
    change: r.change,
  }));
}

/**
 * GET /v1/transactions: the member's transactions, newest first, each with its
 * category (theirs, learned or automatic) and its hidden, note, tag and split fields.
 */
async function transactions(userId, { account, from } = {}) {
  const txnDb = require('../db/transactions');
  const { autoCategorize } = require('../lib/transaction-categories');
  const { computeLearnedSuggestions } = require('../services/transaction-rules');
  const scope = account ? { account } : { spendingOnly: true };
  const [rows, preferences, relationships] = await Promise.all([
    from ? txnDb.getTransactionsWithCategory(userId, MAX_TXN_ROWS, { ...scope, from })
      : txnDb.getTransactionsWithCategory(userId, 500, scope),
    txnDb.getLearnedCategoryPreferences(userId),
    txnDb.getRelationships(userId, { from: from || null }),
  ]);
  const learned = new Map(computeLearnedSuggestions(
    preferences, rows.filter((row) => !row.category_group)
  ).map((suggestion) => [String(suggestion.transaction_id), suggestion]));
  const out = rows.map((r) => {
    const relationship = relationships.get(String(r.id));
    const annotated = relationship ? { ...r, relationship_type: relationship.type, relationship_confidence: relationship.confidence } : r;
    if (annotated.category_group) return annotated;
    const suggestion = learned.get(String(r.id));
    if (suggestion) return {
      ...annotated,
      category_group: suggestion.category_group,
      category: suggestion.category,
      category_source: 'learned',
      category_confidence: suggestion.confidence,
    };
    const auto = autoCategorize(annotated.description, annotated.amount, annotated.relationship_type);
    return auto ? { ...annotated, category_group: auto.group, category: auto.category, category_source: 'auto' } : annotated;
  });
  // Session 2 – Transaction detail: additive hidden / reviewed / note /
  // merchant_name / tags / splits fields (side tables, user-scoped).
  const detailDb = require('../db/transaction-detail');
  const extras = await detailDb.getExtras(userId, out.map((r) => r.id));
  return detailDb.attachExtras(out, extras);
}

/** GET /v1/transactions/recurring: detected and manual items merged, less cancelled ones. */
async function recurring(userId) {
  const txnDb = require('../db/transactions');
  const { detectRecurringTransactions } = require('../services/transaction-rules');
  const recurringDb = require('../db/recurring-items');
  const manual = recurringDb.listRecurringItems(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      // Manual items are additive: still return detected rows, but flag it.
      console.error('/api/v1/transactions/recurring manual items error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  // HEL-191 cancellations are additive in the same way.
  const cancels = recurringDb.listCancellations(userId).then(
    (rows) => ({ rows, failed: false }),
    (e) => {
      console.error('/api/v1/transactions/recurring cancellations error:', safeError(e));
      return { rows: [], failed: true };
    }
  );
  const rows = await txnDb.getTransactionsWithCategory(userId, 2000, { spendingOnly: true });
  const ordinaryRows = await txnDb.withRelationships(userId, rows);
  const { getEffectivePayments } = require('../db/transaction-detail');
  const found = detectRecurringTransactions(await getEffectivePayments(userId, ordinaryRows));
  const { keepSavedKeys, mergeRecurring, applyCancellations } = await import('../shared/recurring.mjs');
  const [{ rows: manualRows, failed: manualFailed }, { rows: cancelRows, failed: cancelFailed }] = await Promise.all([manual, cancels]);
  const detected = keepSavedKeys(found, [...manualRows.map((r) => r.source_key), ...cancelRows.map((r) => r.key)]);
  // Cancelled items leave `recurring` (so they stop counting in upcoming
  // bills) unless a charge came back after the cancel day.
  const { active, cancelled } = applyCancellations(mergeRecurring(detected, manualRows), cancelRows, detected);
  return { recurring: active, cancelled, incomplete: manualFailed || cancelFailed };
}

module.exports = { score, snapshots, transactions, recurring };
