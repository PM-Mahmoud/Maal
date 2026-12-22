'use strict';
// iPhone app log-ins: single-use codes and one key per signed-in iPhone.
// Callers pass hashes only; the code and the key themselves are never stored.
// The rules are in lib/app-sign-in.js.
const pool = require('./pool');

const CODE_TTL_SECONDS = 60;
const IDLE_DAYS = 30;
const MAX_DEVICES = 10;

// A key works only while it was used in the last IDLE_DAYS and the member's
// password is the one it was issued under. `s` is app_sign_ins, `cv` the
// member's credential_versions row (none yet = version 0).
const LIVE = `s.last_used_at > NOW() - make_interval(days => ${IDLE_DAYS})
      AND s.credential_version = COALESCE(cv.version, 0)`;

// One outstanding code per member: a new one replaces the last.
async function issueCode({ userId, codeHash, challenge, credentialVersion }) {
  await pool.query(
    `INSERT INTO app_sign_in_codes (user_id, code_hash, code_challenge, credential_version, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + make_interval(secs => ${CODE_TTL_SECONDS}))
     ON CONFLICT (user_id) DO UPDATE
       SET code_hash = EXCLUDED.code_hash, code_challenge = EXCLUDED.code_challenge,
           credential_version = EXCLUDED.credential_version, expires_at = EXCLUDED.expires_at`,
    [userId, codeHash, challenge, credentialVersion]
  );
}

// Swaps a code for a key. The DELETE is what makes the code single-use: any
// attempt burns it, right or wrong. Returns { id, userId } or null.
async function redeemCode({ codeHash, challenge, keyHash, deviceName }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [code] } = await client.query(
      `DELETE FROM app_sign_in_codes WHERE code_hash = $1
       RETURNING user_id, code_challenge, credential_version, expires_at > NOW() AS live`,
      [codeHash]
    );
    let signIn = null;
    if (code && code.live && code.code_challenge === challenge) {
      // The lock keeps the device cap true when two iPhones log in at once.
      const { rows: [user] } = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [code.user_id]);
      const { rows: [credential] } = await client.query('SELECT version FROM credential_versions WHERE user_id = $1', [code.user_id]);
      if (user && Number(credential ? credential.version : 0) === Number(code.credential_version)) {
        // Clear dead log-ins, then the longest-unused ones over the cap.
        await client.query(
          `DELETE FROM app_sign_ins s WHERE s.user_id = $1
             AND (s.last_used_at <= NOW() - make_interval(days => ${IDLE_DAYS}) OR s.credential_version <> $2)`,
          [code.user_id, code.credential_version]
        );
        await client.query(
          `DELETE FROM app_sign_ins WHERE user_id = $1 AND id IN (
             SELECT id FROM app_sign_ins WHERE user_id = $1
              ORDER BY last_used_at DESC, id DESC OFFSET ${MAX_DEVICES - 1})`,
          [code.user_id]
        );
        const { rows: [row] } = await client.query(
          `INSERT INTO app_sign_ins (user_id, key_hash, device_name, credential_version)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [code.user_id, keyHash, deviceName, code.credential_version]
        );
        signIn = { id: String(row.id), userId: Number(code.user_id) };
      }
    }
    await client.query('COMMIT');
    return signIn;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// The member a key belongs to, or null when the key is unknown, unused for too
// long, or from before a password change. The last-used time moves at most once
// an hour, and only ever updates a row that still exists.
async function findByKey(keyHash) {
  const { rows: [row] } = await pool.query(
    `SELECT s.id, s.user_id, s.credential_version, s.last_used_at < NOW() - INTERVAL '1 hour' AS stale,
            u.email, u.name, u.provider, u.email_verified
       FROM app_sign_ins s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN credential_versions cv ON cv.user_id = s.user_id
      WHERE s.key_hash = $1 AND ${LIVE}`,
    [keyHash]
  );
  if (!row) return null;
  if (row.stale) await pool.query('UPDATE app_sign_ins SET last_used_at = NOW() WHERE id = $1 AND user_id = $2', [row.id, row.user_id]);
  return {
    id: String(row.id), userId: Number(row.user_id), credentialVersion: Number(row.credential_version),
    email: row.email, name: row.name, provider: row.provider, emailVerified: !!row.email_verified,
  };
}

async function listForUser(userId) {
  const { rows } = await pool.query(
    `SELECT s.id, s.device_name, s.created_at, s.last_used_at
       FROM app_sign_ins s
       LEFT JOIN credential_versions cv ON cv.user_id = s.user_id
      WHERE s.user_id = $1 AND ${LIVE}
      ORDER BY s.last_used_at DESC, s.id DESC`,
    [userId]
  );
  return rows;
}

async function remove(userId, id) {
  const { rowCount } = await pool.query('DELETE FROM app_sign_ins WHERE id = $1 AND user_id = $2', [id, userId]);
  return rowCount > 0;
}

// Every iPhone, plus a code that has not been used yet.
async function removeAll(userId) {
  await pool.query('DELETE FROM app_sign_in_codes WHERE user_id = $1', [userId]);
  const { rowCount } = await pool.query('DELETE FROM app_sign_ins WHERE user_id = $1', [userId]);
  return rowCount;
}

module.exports = { CODE_TTL_SECONDS, IDLE_DAYS, MAX_DEVICES, issueCode, redeemCode, findByKey, listForUser, remove, removeAll };
