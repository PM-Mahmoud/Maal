'use strict';

const pool = require('./pool');
const { IP_MAX, IP_WINDOW_MINUTES, ACCOUNT_MAX, ACCOUNT_WINDOW_HOURS } = require('../lib/otp-lockout');

// Atomically spend one guess. The row is inserted only while both limits have
// room, so parallel requests cannot exceed them. Returns { allowed: true } or
// { allowed: false, retryAt } (the later of the two limits that apply).
async function reserveOtpAttempt(userId, ipHash) {
  await pool.query(
    `DELETE FROM otp_failure_events
      WHERE user_id = $1 AND created_at < NOW() - make_interval(hours => $2)`,
    [userId, ACCOUNT_WINDOW_HOURS]
  );
  const { rows } = await pool.query(
    `INSERT INTO otp_failure_events (user_id, ip_hash)
     SELECT $1, $2
      WHERE (SELECT COUNT(*) FROM otp_failure_events
              WHERE user_id = $1 AND ip_hash = $2
                AND created_at > NOW() - make_interval(mins => $3)) < $4
        AND (SELECT COUNT(*) FROM otp_failure_events
              WHERE user_id = $1
                AND created_at > NOW() - make_interval(hours => $5)) < $6
     RETURNING id`,
    [userId, ipHash, IP_WINDOW_MINUTES, IP_MAX, ACCOUNT_WINDOW_HOURS, ACCOUNT_MAX]
  );
  if (rows.length) return { allowed: true };
  // The limit lifts when the Nth most recent guess ages out of its window.
  const { rows: r } = await pool.query(
    `SELECT GREATEST(
       (SELECT created_at + make_interval(mins => $3) FROM otp_failure_events
         WHERE user_id = $1 AND ip_hash = $2 ORDER BY created_at DESC OFFSET $4 - 1 LIMIT 1),
       (SELECT created_at + make_interval(hours => $5) FROM otp_failure_events
         WHERE user_id = $1 ORDER BY created_at DESC OFFSET $6 - 1 LIMIT 1)
     ) AS retry_at`,
    [userId, ipHash, IP_WINDOW_MINUTES, IP_MAX, ACCOUNT_WINDOW_HOURS, ACCOUNT_MAX]
  );
  return { allowed: false, retryAt: r[0]?.retry_at || new Date(Date.now() + IP_WINDOW_MINUTES * 60000) };
}

// A correct code clears the account's guesses on every network.
async function clearOtpFailures(userId) {
  await pool.query(`DELETE FROM otp_failure_events WHERE user_id = $1`, [userId]);
}

module.exports = { reserveOtpAttempt, clearOtpFailures };
