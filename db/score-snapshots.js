// db/score-snapshots.js
// Daily Maal Score snapshots — one row per user per day (upserted).
//
// Mirrors db/snapshots.js (net worth). The score endpoint recomputes the live
// score from the merged effective profile on every read; this records that
// value at most once per calendar day so the React dashboard has a real history
// series to chart, without the legacy financial_scores table's per-page-load
// row spam.

const { pool } = require('./auth');
const { METHODOLOGY } = require('../lib/score-formula');

// The day in Perth, as for net worth, not the database's UTC day: before 8 am in
// Perth that is still yesterday, so a new score replaced yesterday's.
const TODAY_SQL = "(NOW() AT TIME ZONE 'Australia/Perth')::date";

const UPSERT_SQL = `INSERT INTO maal_score_snapshots (user_id, snap_date, score, band, pillars)
     VALUES ($1, ${TODAY_SQL}, $2, $3, $4)
     ON CONFLICT (user_id, snap_date)
     DO UPDATE SET score = $2, band = $3, pillars = $4`;

const upsertValues = (userId, { score, band, pillars }) => [
  userId, Math.round(Number(score) || 0), band || null,
  JSON.stringify((pillars || []).map((p) => ({ ...p, method: METHODOLOGY }))),
];

// Exactly `days` calendar dates: today plus (days - 1) prior. `days - 366`
// would otherwise return 367 rows for a 366-day request.
const windowDays = (days) => Math.max(1, Math.floor(Number(days) || 1));

// Upsert today's score. Best-effort caller: recording must never fail the live
// score response (see the /api/v1/score handler).
// Each stored part carries the method it was scored with, so a change to the
// formula never shows up as a change in the member's money.
async function recordScoreSnapshot(userId, { score, band, pillars }) {
  if (score == null) return; // not enough data for a score today
  await pool.query(UPSERT_SQL, upsertValues(userId, { score, band, pillars }));
}

// Record today's score and read the history that includes it, in one round trip
// (HEL-170). The outer SELECT can't see the row the same statement writes, so
// today comes from RETURNING and the other days from the table. Same rows as
// recordScoreSnapshot followed by getScoreSnapshots.
async function recordAndGetScoreSnapshots(userId, { score, band, pillars }, days) {
  if (score == null) return getScoreSnapshots(userId, days);
  const { rows } = await pool.query(
    `WITH today AS (${UPSERT_SQL}
       RETURNING snap_date, score, band, pillars
     )
     SELECT snap_date, score, band, pillars FROM today
     UNION ALL
     SELECT snap_date, score, band, pillars
       FROM maal_score_snapshots
      WHERE user_id = $1 AND snap_date >= ${TODAY_SQL} - ($5 - 1)::int
        AND snap_date <> ${TODAY_SQL}
     ORDER BY snap_date ASC`,
    [...upsertValues(userId, { score, band, pillars }), windowDays(days)]
  );
  return rows;
}

async function getScoreSnapshots(userId, days) {
  const result = await pool.query(
    `SELECT snap_date, score, band, pillars
     FROM maal_score_snapshots
     WHERE user_id = $1 AND snap_date >= ${TODAY_SQL} - ($2 - 1)::int
     ORDER BY snap_date ASC`,
    [userId, windowDays(days)]
  );
  return result.rows;
}

const partsOf = (row) => (Array.isArray(row && row.pillars) ? row.pillars : []);
const isCurrent = (row) => partsOf(row).some((p) => p && p.method === METHODOLOGY);

// Pure: reduce snapshot rows to the { value, at, parts } history series the
// chart expects, oldest first. Only scores made with today's formula are kept:
// the ones before it measured different things. Kept DB-free so it's testable.
function shapeScoreSnapshotHistory(rows) {
  return (rows || [])
    .filter((r) => r && r.score != null && isCurrent(r))
    .map((r) => ({
      value: Number(r.score), at: r.snap_date,
      parts: Object.fromEntries(partsOf(r).map((p) => [p.key, p.score == null ? null : Number(p.score)])),
    }))
    .filter((p) => Number.isFinite(p.value));
}

// Pure: the last score from an earlier formula, for the note that explains a
// score that moved because the method changed. Shown for 60 days.
function previousMethodScore(rows, today = new Date()) {
  const old = (rows || []).filter((r) => r && r.score != null && !isCurrent(r)).pop();
  const at = old && new Date(old.snap_date).getTime();
  if (!old || !Number.isFinite(at) || today.getTime() - at > 60 * 86400000) return null;
  return { score: Number(old.score), at: old.snap_date };
}

module.exports = { recordScoreSnapshot, recordAndGetScoreSnapshots, getScoreSnapshots, shapeScoreSnapshotHistory, previousMethodScore };
