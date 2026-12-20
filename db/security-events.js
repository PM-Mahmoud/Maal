'use strict';
// Security event log (HEL-284). Every read is scoped to one user in the SQL.
const pool = require('./pool');

const RETENTION_DAYS = 400;

async function insertEvent({ userId = null, email = null, type, outcome = 'success', method = null, ipHash = null, network = null, device = null, actor = null }) {
  // A failed sign-in knows only the email typed. Resolve it in the statement;
  // when no account matches, nothing is written (no log of arbitrary addresses).
  if (userId == null && email) {
    const { rowCount } = await pool.query(
      `INSERT INTO security_events (user_id, event_type, outcome, method, ip_hash, network, device)
       SELECT id, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email, type, outcome, method, ipHash, network, device]
    );
    return rowCount;
  }
  const { rowCount } = await pool.query(
    `INSERT INTO security_events (user_id, event_type, outcome, method, ip_hash, network, device, actor)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [userId, type, outcome, method, ipHash, network, device, actor]
  );
  return rowCount;
}

// The member's own recent events. Never returns ip_hash.
async function listForUser(userId, limit = 50) {
  const capped = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const { rows } = await pool.query(
    `SELECT id, event_type, outcome, method, network, device, created_at
       FROM security_events
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    [userId, capped]
  );
  return rows;
}

// Recent admin events (no member), for the admin page.
async function listAdminEvents(limit = 50) {
  const { rows } = await pool.query(
    `SELECT event_type, outcome, actor, network, device, created_at
       FROM security_events
      WHERE user_id IS NULL
      ORDER BY created_at DESC, id DESC
      LIMIT $1`,
    [limit]
  );
  return rows;
}

// Retention: one user's rows older than RETENTION_DAYS.
async function purgeExpiredForUser(userId) {
  const { rowCount } = await pool.query(
    `DELETE FROM security_events
      WHERE user_id = $1 AND created_at < NOW() - make_interval(days => $2::int)`,
    [userId, RETENTION_DAYS]
  );
  return rowCount;
}

// Retention for admin events, which have no user.
async function purgeExpiredAdminEvents() {
  const { rowCount } = await pool.query(
    `DELETE FROM security_events
      WHERE user_id IS NULL AND created_at < NOW() - make_interval(days => $1::int)`,
    [RETENTION_DAYS]
  );
  return rowCount;
}

module.exports = { RETENTION_DAYS, insertEvent, listForUser, listAdminEvents, purgeExpiredForUser, purgeExpiredAdminEvents };
