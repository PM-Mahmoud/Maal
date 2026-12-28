'use strict';
// db/training-pairs.js — de-identified advisor training pairs (see
// lib/training-pairs.js). Every per-member query filters by user_id in SQL.

const pool = require('./pool');

async function insert(userId, { question, context, answer, drafter, checker }) {
  const { POLICY_VERSION } = require('../lib/training-consent');
  await pool.query(
    `INSERT INTO advisor_training_pairs (user_id, question, context, answer, drafter, checker, consent_policy_version)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)`,
    [userId, question, JSON.stringify(context || []), answer, drafter, checker || null, POLICY_VERSION]
  );
}

// Opt-out: the member's pairs go at once.
async function deleteForUser(userId) {
  const { rowCount } = await pool.query('DELETE FROM advisor_training_pairs WHERE user_id = $1', [userId]);
  return rowCount;
}

// Operator export only (scripts/export-training-pairs.js), never a route.
async function listForExport({ statuses = ['approved'], limit = 50000 } = {}) {
  const { rows } = await pool.query(
    `SELECT id, user_id, question, context, answer, drafter, checker, review_status, created_at
       FROM advisor_training_pairs
      WHERE review_status = ANY($1::text[])
      ORDER BY created_at ASC, id ASC
      LIMIT $2`,
    [statuses, limit]
  );
  return rows;
}

async function consentsForUsers(userIds) {
  if (!userIds.length) return new Map();
  const { rows } = await pool.query(
    `SELECT user_id, scope, granted, source, policy_version, created_at
       FROM training_consents
      WHERE user_id = ANY($1::bigint[])
      ORDER BY created_at ASC, id ASC`,
    [userIds]
  );
  const map = new Map();
  for (const r of rows) {
    const k = String(r.user_id);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return map;
}

module.exports = { insert, deleteForUser, listForExport, consentsForUsers };
