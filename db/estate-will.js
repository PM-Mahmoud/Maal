'use strict';
// db/estate-will.js — the member's will (estate_wills). Every query filters by
// user_id in the SQL itself.
const pool = require('./pool');

const COLS = `user_id, will_type, data, status, created_doc_at, changed_since_created,
  to_char(signed_on, 'YYYY-MM-DD') AS signed_on, to_char(next_review, 'YYYY-MM-DD') AS next_review,
  signed_copies, created_at, updated_at`;

async function getWill(userId) {
  const { rows } = await pool.query(`SELECT ${COLS} FROM estate_wills WHERE user_id = $1`, [userId]);
  return rows[0] || null;
}

/** Save the builder's answers. Editing a created will marks it changed. */
async function saveDraft(userId, willType, data) {
  const { rows } = await pool.query(
    `INSERT INTO estate_wills (user_id, will_type, data) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET will_type = EXCLUDED.will_type, data = EXCLUDED.data,
       changed_since_created = (estate_wills.status <> 'draft'), updated_at = NOW()
     WHERE estate_wills.user_id = $1
     RETURNING ${COLS}`,
    [userId, willType, JSON.stringify(data)],
  );
  return rows[0] || null;
}

/** Create (or re-create) the will documents. A signed will goes back to "to sign". */
async function markCreated(userId, nextReview) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET status = 'created', created_doc_at = NOW(), changed_since_created = FALSE,
       signed_on = NULL, next_review = $2, updated_at = NOW()
     WHERE user_id = $1 RETURNING ${COLS}`,
    [userId, nextReview],
  );
  return rows[0] || null;
}

async function markSigned(userId, signedOn, nextReview) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET status = 'signed', signed_on = $2, next_review = $3, updated_at = NOW()
     WHERE user_id = $1 AND status <> 'draft' RETURNING ${COLS}`,
    [userId, signedOn, nextReview],
  );
  return rows[0] || null;
}

async function setSignedCopy(userId, docKey, entry) {
  const { rows } = await pool.query(
    `UPDATE estate_wills SET signed_copies = signed_copies || jsonb_build_object($2::text, $3::jsonb), updated_at = NOW()
     WHERE user_id = $1 RETURNING ${COLS}`,
    [userId, docKey, JSON.stringify(entry)],
  );
  return rows[0] || null;
}

async function deleteWill(userId) {
  const { rowCount } = await pool.query('DELETE FROM estate_wills WHERE user_id = $1', [userId]);
  return rowCount > 0;
}

module.exports = { getWill, saveDraft, markCreated, markSigned, setSignedCopy, deleteWill };
