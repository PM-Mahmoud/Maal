'use strict';
// db/weekly-recap-wording.js: storage for the AI-written weekly recap (HEL-413).
// Read by the member's own recap (filtered by user_id) and written by the nightly
// run in services/weekly-recap-wording.js.

const pool = require('./pool');
const { payersSql } = require('./household-shares');

const MAX_ATTEMPTS = 3;
const MAX_WRITES = 3; // per member per week, when late transactions change the facts

/** The member's saved wording for a week, only if it was written for these facts. */
async function getWording(userId, weekStart, factsHash) {
  const { rows } = await pool.query(
    'SELECT wording FROM weekly_recap_wording WHERE user_id = $1 AND week_start = $2::date AND facts_hash = $3',
    [userId, weekStart, factsHash]
  );
  return rows[0]?.wording || null;
}

/** Members after `afterId`, by id, with what hasAccess() needs. */
async function membersAfter(afterId, limit) {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.plan, t.ends_at AS trial_ends_at,
            ${payersSql('u.id')} AS payers
       FROM users u LEFT JOIN user_trials t ON t.user_id = u.id
      WHERE u.id > $1 ORDER BY u.id LIMIT $2`,
    [afterId, limit]
  );
  return rows;
}

/**
 * Claim the next page of tonight's members, or null when there is nothing to do.
 * A page that failed, or whose server died, is given again after a wait, three
 * times at most. Only one server gets a page.
 */
async function claimRun(day) {
  const again = await pool.query(
    `UPDATE weekly_recap_runs SET status = 'preparing', attempts = attempts + 1, updated_at = NOW()
      WHERE id = (SELECT id FROM weekly_recap_runs
                   WHERE run_day = $1::date AND attempts < $2
                     AND ((status = 'failed' AND updated_at < NOW() - INTERVAL '10 minutes')
                       OR (status = 'preparing' AND updated_at < NOW() - INTERVAL '30 minutes'))
                   ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, after_user_id, attempts`,
    [day, MAX_ATTEMPTS]
  );
  if (again.rows[0]) {
    await releaseRequests(again.rows[0].id);
    return toRun(again.rows[0]);
  }
  // Each page starts where the one before it ended. The last page of the night
  // has no last_user_id, so nothing follows it.
  const next = await pool.query(
    `INSERT INTO weekly_recap_runs (run_day, after_user_id)
     SELECT $1::date, COALESCE(p.last_user_id, 0)
       FROM (SELECT 1) one
       LEFT JOIN LATERAL (SELECT last_user_id FROM weekly_recap_runs
                           WHERE run_day = $1::date ORDER BY after_user_id DESC LIMIT 1) p ON TRUE
      WHERE p.last_user_id IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM weekly_recap_runs WHERE run_day = $1::date)
     ON CONFLICT (run_day, after_user_id) DO NOTHING
     RETURNING id, after_user_id, attempts`,
    [day]
  );
  return next.rows[0] ? toRun(next.rows[0]) : null;
}

const toRun = (r) => ({ id: Number(r.id), afterUserId: Number(r.after_user_id), lastTry: r.attempts >= MAX_ATTEMPTS });

async function setPageEnd(runId, lastUserId) {
  await pool.query('UPDATE weekly_recap_runs SET last_user_id = $2, updated_at = NOW() WHERE id = $1', [runId, lastUserId]);
}

async function setRun(runId, status, batchId = null) {
  await pool.query(
    'UPDATE weekly_recap_runs SET status = $2, batch_id = COALESCE($3, batch_id), updated_at = NOW() WHERE id = $1',
    [runId, status, batchId]
  );
}

/**
 * Note that a member's recap is being written. False when their saved words
 * already fit these facts, a request is still out, or the week's limit is used.
 */
async function startRequest({ userId, weekStart, runId, requestId, factsHash }) {
  const { rowCount } = await pool.query(
    `INSERT INTO weekly_recap_wording AS w (user_id, week_start, run_id, request_id, request_hash)
     VALUES ($1, $2::date, $3, $4, $5)
     ON CONFLICT (user_id, week_start) DO UPDATE
       SET run_id = EXCLUDED.run_id, request_id = EXCLUDED.request_id, request_hash = EXCLUDED.request_hash, updated_at = NOW()
     WHERE w.facts_hash IS DISTINCT FROM EXCLUDED.request_hash AND w.writes < $6
       AND (w.request_id IS NULL OR w.updated_at < NOW() - INTERVAL '26 hours')`,
    [userId, weekStart, runId, requestId, factsHash, MAX_WRITES]
  );
  return rowCount === 1;
}

/** The hash a request was written for, or null when the member or request is gone. */
async function openRequest(requestId) {
  const { rows } = await pool.query(
    'SELECT user_id, week_start::text AS week_start, request_hash FROM weekly_recap_wording WHERE request_id = $1',
    [requestId]
  );
  return rows[0] || null;
}

/** Save an answer. Null wording keeps what was there, but counts as a try. */
async function finishRequest(requestId, wording) {
  await pool.query(
    `UPDATE weekly_recap_wording
        SET wording = COALESCE($2::jsonb, wording),
            facts_hash = CASE WHEN $2::jsonb IS NULL THEN facts_hash ELSE request_hash END,
            request_id = NULL, request_hash = NULL, writes = writes + 1, updated_at = NOW()
      WHERE request_id = $1`,
    [requestId, wording ? JSON.stringify(wording) : null]
  );
}

/** Forget the requests of a page that was never sent, or whose batch is gone. */
async function releaseRequests(runId) {
  await pool.query('UPDATE weekly_recap_wording SET request_id = NULL, request_hash = NULL WHERE run_id = $1', [runId]);
}

/** Pages of earlier nights that were never sent: free their members for tonight. */
async function releaseUnsent(day) {
  const { rows } = await pool.query(
    `UPDATE weekly_recap_runs SET status = 'done', updated_at = NOW()
      WHERE run_day < $1::date AND status IN ('preparing', 'failed') AND updated_at < NOW() - INTERVAL '30 minutes'
      RETURNING id`,
    [day]
  );
  for (const row of rows) await releaseRequests(row.id);
}

/**
 * Claim one batch to look at: sent and not collected, or collected and not yet
 * deleted at the provider. Each is looked at every 10 minutes at most, by one server.
 */
async function claimBatch() {
  const { rows } = await pool.query(
    `UPDATE weekly_recap_runs SET updated_at = NOW()
      WHERE id = (SELECT id FROM weekly_recap_runs
                   WHERE status IN ('sent', 'collected') AND updated_at < NOW() - INTERVAL '10 minutes'
                   ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, status, batch_id`
  );
  return rows[0] ? { id: Number(rows[0].id), status: rows[0].status, batchId: rows[0].batch_id } : null;
}

/** Old weeks are never shown again. Runs stay until the provider's own 29 days are over. */
async function removeOld(weekStart) {
  await pool.query("DELETE FROM weekly_recap_wording WHERE week_start < $1::date - 14", [weekStart]);
  await pool.query("DELETE FROM weekly_recap_runs WHERE run_day < $1::date - 35", [weekStart]);
}

module.exports = {
  getWording, membersAfter, claimRun, setPageEnd, setRun, startRequest, openRequest, finishRequest,
  releaseRequests, releaseUnsent, claimBatch, removeOld, MAX_WRITES,
};
