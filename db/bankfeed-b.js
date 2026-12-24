'use strict';

// Bank feed B's own records: which banks a member shares, the reports made from
// them, and their Smart Scores. Every query filters by user_id.

const pool = require('./pool');

const LIVE = 'c.ended_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > NOW())';

/**
 * Saves a bank login the provider told us about, and which reference it came
 * from. Repeats are harmless: an ended one stays ended. Throws when the login
 * is already another member's, because refreshing it would fetch their data.
 */
async function saveConsent(userId, { seedId, bankName, expiresAt, reference }) {
  const { rowCount } = await pool.query(
    `WITH saved AS (
       INSERT INTO bankfeed_b_consents AS c (seed_id, user_id, bank_name, expires_at) VALUES ($2, $1, $3, $4)
       ON CONFLICT (seed_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, bank_name = EXCLUDED.bank_name
         WHERE c.user_id = EXCLUDED.user_id
       RETURNING seed_id, user_id)
     INSERT INTO bankfeed_b_applications AS a (reference, user_id, seed_id)
       SELECT $5, user_id, seed_id FROM saved
     ON CONFLICT (reference) DO UPDATE SET seed_id = EXCLUDED.seed_id WHERE a.user_id = EXCLUDED.user_id`,
    [userId, seedId, bankName, expiresAt, reference]
  );
  if (!rowCount) throw new Error('A bank feed B login belongs to another member');
}

/** The report for a reference is ready. It can arrive before the login it belongs to. */
async function saveReport(userId, { reference, applicationId }) {
  await pool.query(
    `INSERT INTO bankfeed_b_applications AS a (reference, user_id, application_id, ready_at) VALUES ($2, $1, $3, NOW())
     ON CONFLICT (reference) DO UPDATE SET application_id = EXCLUDED.application_id, ready_at = COALESCE(a.ready_at, NOW())
       WHERE a.user_id = EXCLUDED.user_id`,
    [userId, reference, applicationId]
  );
}

/** Banks being shared now, newest login first. */
async function listLiveConsents(userId) {
  const { rows } = await pool.query(
    `SELECT c.seed_id, c.bank_name, c.expires_at FROM bankfeed_b_consents c
      WHERE c.user_id = $1 AND ${LIVE} ORDER BY c.created_at DESC, c.seed_id DESC LIMIT 50`,
    [userId]
  );
  return rows;
}

/** The newest finished report of each bank being shared now, newest login first. */
async function listReadyReports(userId) {
  const { rows } = await pool.query(
    `SELECT c.seed_id, c.bank_name, a.reference, a.application_id
       FROM bankfeed_b_consents c
       JOIN LATERAL (
         SELECT reference, application_id FROM bankfeed_b_applications
          WHERE user_id = c.user_id AND seed_id = c.seed_id AND ready_at IS NOT NULL
          ORDER BY created_at DESC, ready_at DESC LIMIT 1) a ON TRUE
      WHERE c.user_id = $1 AND ${LIVE} ORDER BY c.created_at DESC, c.seed_id DESC LIMIT 50`,
    [userId]
  );
  return rows;
}

/** Stops using every login of the member. The rows stay: they are the only handle to a permission still live at the provider. */
async function endConsents(userId) {
  const { rowCount } = await pool.query(
    'UPDATE bankfeed_b_consents SET ended_at = NOW() WHERE user_id = $1 AND ended_at IS NULL', [userId]
  );
  return rowCount;
}

/**
 * Books a refresh before asking for it, because the plan includes a set number
 * a month. False when the member has used them, or this bank had one within
 * `gapHours`. The member's rows are locked so two sweeps cannot both pass.
 */
async function reserveRefresh(userId, { seedId, reference, limit, gapHours }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM bankfeed_b_consents WHERE user_id = $1 ORDER BY seed_id FOR UPDATE', [userId]);
    const { rowCount } = await client.query(
      `INSERT INTO bankfeed_b_applications (reference, user_id, seed_id, is_refresh)
       SELECT $2, $1, $3, TRUE
        WHERE (SELECT COUNT(*) FROM bankfeed_b_applications
                WHERE user_id = $1 AND is_refresh AND created_at > NOW() - INTERVAL '31 days') < $4
          AND NOT EXISTS (SELECT 1 FROM bankfeed_b_applications
                WHERE user_id = $1 AND seed_id = $3 AND created_at > NOW() - make_interval(hours => $5))`,
      [userId, reference, seedId, limit, gapHours]
    );
    await client.query('COMMIT');
    return rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Gives a booked refresh back when the provider refused it. */
async function cancelRefresh(userId, reference) {
  await pool.query(
    'DELETE FROM bankfeed_b_applications WHERE user_id = $1 AND reference = $2 AND is_refresh AND ready_at IS NULL', [userId, reference]
  );
}

/** Whether this reference is a finished report of a bank still shared, with no score yet. */
async function needsScore(userId, reference) {
  const { rows } = await pool.query(
    `SELECT 1 FROM bankfeed_b_applications a
       JOIN bankfeed_b_consents c ON c.seed_id = a.seed_id AND c.user_id = a.user_id
      WHERE a.user_id = $1 AND a.reference = $2 AND a.ready_at IS NOT NULL AND ${LIVE}
        AND NOT EXISTS (SELECT 1 FROM bankfeed_b_scores s WHERE s.user_id = a.user_id AND s.reference = a.reference)`,
    [userId, reference]
  );
  return rows.length > 0;
}

/** Saved only while the bank is still shared: the member may have disconnected during the call. */
async function saveScore(userId, reference, score) {
  await pool.query(
    `INSERT INTO bankfeed_b_scores (reference, user_id, score_id, score, grade, override_code, factors)
     SELECT a.reference, a.user_id, $3, $4, $5, $6, $7::jsonb
       FROM bankfeed_b_applications a
       JOIN bankfeed_b_consents c ON c.seed_id = a.seed_id AND c.user_id = a.user_id
      WHERE a.user_id = $1 AND a.reference = $2 AND ${LIVE}
     ON CONFLICT (reference) DO NOTHING`,
    [userId, reference, score.score_id, score.score, score.grade, score.override_code, JSON.stringify(score.factors)]
  );
}

/** Newest first: with several banks each has its own. */
async function listScores(userId, limit = 12) {
  const { rows } = await pool.query(
    `SELECT s.reference, c.bank_name, s.score, s.grade, s.override_code, s.factors, s.created_at
       FROM bankfeed_b_scores s
       JOIN bankfeed_b_applications a ON a.reference = s.reference AND a.user_id = s.user_id
       JOIN bankfeed_b_consents c ON c.seed_id = a.seed_id AND c.user_id = s.user_id
      WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT $2`,
    [userId, limit]
  );
  return rows.map((row) => ({ ...row, grade: row.grade === null ? null : Number(row.grade) }));
}

async function deleteScores(userId) {
  await pool.query('DELETE FROM bankfeed_b_scores WHERE user_id = $1', [userId]);
}

module.exports = {
  saveConsent, saveReport, listLiveConsents, listReadyReports, endConsents,
  reserveRefresh, cancelRefresh, needsScore, saveScore, listScores, deleteScores,
};
