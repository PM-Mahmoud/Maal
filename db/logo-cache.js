'use strict';
// db/logo-cache.js: HEL-195 shared logo cache (no per-user rows, so no
// user_id filter: the table holds public brand images keyed by ticker or
// domain, never member data).
const pool = require('./pool');

async function getLogo(key) {
  const { rows } = await pool.query(
    'SELECT status, content_type, image, fetched_at FROM logo_cache WHERE logo_key = $1',
    [key]
  );
  return rows[0] || null;
}

async function saveLogo(key, { status, contentType = null, image = null }) {
  await pool.query(
    `INSERT INTO logo_cache (logo_key, status, content_type, image, fetched_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (logo_key) DO UPDATE SET
       status = EXCLUDED.status, content_type = EXCLUDED.content_type,
       image = EXCLUDED.image, fetched_at = EXCLUDED.fetched_at`,
    [key, status, contentType, image]
  );
}

/**
 * Reserves one logo.dev call in today's (UTC) count, atomically, unless the
 * count has reached `cap`. Returns the new total, or null when the cap is hit.
 */
async function reserveCall(cap) {
  const { rows } = await pool.query(
    `INSERT INTO logo_api_usage (day, calls) VALUES ((NOW() AT TIME ZONE 'UTC')::date, 1)
     ON CONFLICT (day) DO UPDATE SET calls = logo_api_usage.calls + 1
       WHERE logo_api_usage.calls < $1
     RETURNING calls`,
    [cap]
  );
  return rows[0] ? Number(rows[0].calls) : null;
}

module.exports = { getLogo, saveLogo, reserveCall };
