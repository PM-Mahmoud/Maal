'use strict';
// db/estate-will.js — the member's will (estate_wills). Every query filters by
// user_id in the SQL itself.
const pool = require('./pool');

const COLS = `user_id, will_type, data, status, created_doc_at, changed_since_created,
  to_char(signed_on, 'YYYY-MM-DD') AS signed_on, to_char(next_review, 'YYYY-MM-DD') AS next_review,
  signed_copies, created_data, created_at, updated_at`;

async function getWill(userId) {
  const { rows } = await pool.query(`SELECT ${COLS} FROM estate_wills WHERE user_id = $1`, [userId]);
  return rows[0] || null;
}

// The version a scan or a signing date is for. JavaScript dates stop at milliseconds.
const SAME_VERSION = "date_trunc('milliseconds', created_doc_at) = $4";

/** Save the builder's answers. A created will is marked changed while they differ from the ones it was created from. */
async function saveDraft(userId, willType, data) {
  const { rows } = await pool.query(
    `INSERT INTO estate_wills (user_id, will_type, data) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET will_type = EXCLUDED.will_type, data = EXCLUDED.data,
       changed_since_created = (estate_wills.status <> 'draft' AND EXCLUDED.data IS DISTINCT FROM estate_wills.created_data), updated_at = NOW()
     WHERE estate_wills.user_id = $1
     RETURNING ${COLS}`,
    [userId, willType, JSON.stringify(data)],
  );
  return rows[0] || null;
}

/**
 * Create (or re-create) the will documents from `data`, the checked answers. A
 * signed will goes back to "to sign". `read` is the stored answers that were
 * checked: if they have changed since, nothing happens and this returns null.
 */
async function markCreated(userId, nextReview, { read, data, copies }) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET status = 'created', created_doc_at = NOW(), changed_since_created = FALSE,
       data = $4::jsonb, created_data = $4::jsonb, signed_copies = $5::jsonb,
       signed_on = NULL, next_review = $2, updated_at = NOW()
     WHERE user_id = $1 AND data = $3::jsonb AND will_type = $6 RETURNING ${COLS}`,
    [userId, nextReview, JSON.stringify(read), JSON.stringify(data), JSON.stringify(copies), data.willType],
  );
  return rows[0] || null;
}

/** Null when the will was created again since `version` (its created_doc_at). */
async function markSigned(userId, signedOn, nextReview, version) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET status = 'signed', signed_on = $2, next_review = $3, updated_at = NOW()
     WHERE user_id = $1 AND status <> 'draft' AND ${SAME_VERSION} RETURNING ${COLS}`,
    [userId, signedOn, nextReview, version],
  );
  return rows[0] || null;
}

/** Null when the will was created again since `version`. */
async function setSignedCopy(userId, docKey, entry, version) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET signed_copies = signed_copies || jsonb_build_object($2::text, $3::jsonb), updated_at = NOW()
     WHERE user_id = $1 AND ${SAME_VERSION} RETURNING ${COLS}`,
    [userId, docKey, JSON.stringify(entry), version],
  );
  return rows[0] || null;
}

async function deleteWill(userId) {
  const { rowCount } = await pool.query('DELETE FROM estate_wills WHERE user_id = $1', [userId]);
  return rowCount > 0;
}

/** Signed wills whose yearly review is due, for members who take optional emails. */
async function dueReviews(today, limit = 200) {
  const { rows } = await pool.query(
    `SELECT w.user_id, to_char(w.signed_on, 'YYYY-MM-DD') AS signed_on, to_char(w.next_review, 'YYYY-MM-DD') AS next_review, u.email, u.name
       FROM estate_wills w JOIN users u ON u.id = w.user_id
      WHERE w.status = 'signed' AND w.next_review <= $1 AND u.email IS NOT NULL
        AND COALESCE(u.notification_prefs->>'email_enabled', 'true') <> 'false'
      ORDER BY w.next_review LIMIT $2`,
    [today, limit],
  );
  return rows;
}

/** Move a review date on. True only for the one sweep that gets there first. */
async function moveReview(userId, from, to) {
  const { rowCount } = await pool.query(
    `UPDATE estate_wills SET next_review = $3 WHERE user_id = $1 AND next_review = $2 AND status = 'signed'`,
    [userId, from, to],
  );
  return rowCount === 1;
}

module.exports = { dueReviews, moveReview, getWill, saveDraft, markCreated, markSigned, setSignedCopy, deleteWill };
