'use strict';

const pool = require('./pool');
const { IP_MAX, IP_WINDOW_MINUTES, ACCOUNT_MAX, ACCOUNT_WINDOW_HOURS } = require('../lib/otp-lockout');

// Spend one guess. A per-user transaction-scoped advisory lock serialises
// concurrent guesses for the same account, so the count-then-insert below
// cannot overshoot either limit under READ COMMITTED. Returns
// { allowed: true } or { allowed: false, retryAt } (the later of the limits).
async function reserveOtpAttempt(userId, ipHash) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`otp-failures:${userId}`]);
    await client.query(
      `DELETE FROM otp_failure_events
        WHERE user_id = $1 AND created_at < NOW() - make_interval(hours => $2::int)`,
      [userId, ACCOUNT_WINDOW_HOURS]
    );
    const { rows } = await client.query(
      `INSERT INTO otp_failure_events (user_id, ip_hash)
       SELECT $1, $2
        WHERE (SELECT COUNT(*) FROM otp_failure_events
                WHERE user_id = $1 AND ip_hash = $2
                  AND created_at > NOW() - make_interval(mins => $3::int)) < $4::int
          AND (SELECT COUNT(*) FROM otp_failure_events
                WHERE user_id = $1
                  AND created_at > NOW() - make_interval(hours => $5::int)) < $6::int
       RETURNING id`,
      [userId, ipHash, IP_WINDOW_MINUTES, IP_MAX, ACCOUNT_WINDOW_HOURS, ACCOUNT_MAX]
    );
    let result = { allowed: true };
    if (!rows.length) {
      // The limit lifts when the Nth most recent guess ages out of its window.
      const { rows: r } = await client.query(
        `SELECT GREATEST(
           (SELECT created_at + make_interval(mins => $3::int) FROM otp_failure_events
             WHERE user_id = $1 AND ip_hash = $2 ORDER BY created_at DESC OFFSET ($4::int - 1) LIMIT 1),
           (SELECT created_at + make_interval(hours => $5::int) FROM otp_failure_events
             WHERE user_id = $1 ORDER BY created_at DESC OFFSET ($6::int - 1) LIMIT 1)
         ) AS retry_at`,
        [userId, ipHash, IP_WINDOW_MINUTES, IP_MAX, ACCOUNT_WINDOW_HOURS, ACCOUNT_MAX]
      );
      result = { allowed: false, retryAt: r[0]?.retry_at || new Date(Date.now() + IP_WINDOW_MINUTES * 60000) };
    }
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// A correct code clears the account's guesses on every network.
async function clearOtpFailures(userId) {
  await pool.query(`DELETE FROM otp_failure_events WHERE user_id = $1`, [userId]);
}

module.exports = { reserveOtpAttempt, clearOtpFailures };
