'use strict';

const pool = require('./pool');
const { encryptToken, decryptToken } = require('../services/provider-token-crypto');

async function upsertConnection(userId, provider, tokens) {
  const expiresAt = tokens.expires_in
    ? new Date(Date.now() + Number(tokens.expires_in) * 1000)
    : null;
  const { rows } = await pool.query(
    `INSERT INTO provider_connections
       (user_id, provider, provider_user_id, access_token_encrypted,
        refresh_token_encrypted, token_expires_at, scopes)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id, provider) DO UPDATE SET
       provider_user_id = COALESCE(EXCLUDED.provider_user_id, provider_connections.provider_user_id),
       access_token_encrypted = EXCLUDED.access_token_encrypted,
       refresh_token_encrypted = COALESCE(EXCLUDED.refresh_token_encrypted, provider_connections.refresh_token_encrypted),
       token_expires_at = EXCLUDED.token_expires_at,
       scopes = COALESCE(EXCLUDED.scopes, provider_connections.scopes),
       updated_at = NOW()
     RETURNING id, user_id, provider, provider_user_id, token_expires_at,
               scopes, connected_at, updated_at`,
    [
      userId,
      provider,
      tokens.user_id || tokens.provider_user_id || null,
      encryptToken(tokens.access_token),
      encryptToken(tokens.refresh_token),
      expiresAt,
      tokens.scope || null,
    ]
  );
  return rows[0];
}

async function getConnection(userId, provider) {
  const { rows } = await pool.query(
    `SELECT * FROM provider_connections WHERE user_id = $1 AND provider = $2`,
    [userId, provider]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    access_token: decryptToken(row.access_token_encrypted),
    refresh_token: decryptToken(row.refresh_token_encrypted),
  };
}

async function getConnectionMetadata(userId, provider) {
  const { rows } = await pool.query(
    `SELECT id, provider, provider_user_id, token_expires_at, scopes, connected_at, updated_at
       FROM provider_connections WHERE user_id = $1 AND provider = $2`,
    [userId, provider]
  );
  return rows[0] || null;
}

/** The member a provider knows by this id, connected or not, or null. */
async function findUserIdByProviderUser(provider, providerUserId) {
  const { rows } = await pool.query(
    `SELECT user_id FROM provider_end_users WHERE provider = $1 AND provider_user_id = $2`,
    [provider, providerUserId]
  );
  return rows.length ? Number(rows[0].user_id) : null;
}

/** The id the provider knows this member by, or null before their first bank. */
async function getProviderUserId(userId, provider) {
  const { rows } = await pool.query(
    `SELECT provider_user_id FROM provider_end_users WHERE user_id = $1 AND provider = $2`,
    [userId, provider]
  );
  return rows[0]?.provider_user_id || null;
}

/** Remembers that id. Throws (unique constraint) when it belongs to another member. */
async function saveProviderUserId(userId, provider, providerUserId) {
  await pool.query(
    `INSERT INTO provider_end_users (user_id, provider, provider_user_id) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, provider) DO UPDATE SET provider_user_id = EXCLUDED.provider_user_id`,
    [userId, provider, providerUserId]
  );
}

/** Drops that id, once the provider has deleted the member. */
async function forgetProviderUser(userId, provider) {
  await pool.query('DELETE FROM provider_end_users WHERE user_id = $1 AND provider = $2', [userId, provider]);
}

/** Whether the provider user id belongs to another member. */
async function isLinkedToAnotherUser(userId, provider, providerUserId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM provider_end_users WHERE provider = $1 AND provider_user_id = $2 AND user_id <> $3`,
    [provider, providerUserId, userId]
  );
  return rows.length > 0;
}

/** Every provider that knows this member, connected or not, to withdraw consents before erasure. */
async function listProviderUsers(userId) {
  const { rows } = await pool.query(
    `SELECT provider, provider_user_id FROM provider_end_users WHERE user_id = $1`,
    [userId]
  );
  return rows;
}

/**
 * Saves refreshed tokens on an existing connection. False when it is gone, so
 * an import that was running while the member disconnected cannot bring it back.
 */
async function updateTokens(userId, provider, tokens, connectionId = null) {
  const expiresAt = tokens.expires_in ? new Date(Date.now() + Number(tokens.expires_in) * 1000) : null;
  const { rowCount } = await pool.query(
    `UPDATE provider_connections
        SET access_token_encrypted = $3,
            refresh_token_encrypted = COALESCE($4, refresh_token_encrypted),
            token_expires_at = $5, updated_at = NOW()
      WHERE user_id = $1 AND provider = $2 AND ($6::bigint IS NULL OR id = $6)`,
    [userId, provider, encryptToken(tokens.access_token), encryptToken(tokens.refresh_token), expiresAt, connectionId]
  );
  return rowCount > 0;
}

/**
 * Live connections of the given (lower-case) emails whose newest import was
 * queued more than `hours` ago or failed for good, oldest first.
 * System use only (the daily refresh): it spans members on purpose.
 */
async function listDueForRefresh(provider, emails, { hours = 20, limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT c.user_id, c.provider_user_id
       FROM provider_connections c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN provider_connection_health h ON h.user_id = c.user_id AND h.provider = c.provider
      WHERE c.provider = $1 AND c.provider_user_id IS NOT NULL AND LOWER(u.email) = ANY($4::text[])
        AND COALESCE(h.status, 'unknown') <> 'reauthorization_required'
        AND NOT EXISTS (
          SELECT 1 FROM import_runs r
            LEFT JOIN background_jobs j ON j.id = r.background_job_id AND j.user_id = r.user_id
           WHERE r.user_id = c.user_id AND r.provider = c.provider
             AND r.id = (SELECT MAX(id) FROM import_runs WHERE user_id = c.user_id AND provider = c.provider)
             AND r.status <> 'dead' AND j.status IS DISTINCT FROM 'dead'
             AND r.created_at > NOW() - make_interval(hours => $2))
      ORDER BY c.updated_at
      LIMIT $3`,
    [provider, hours, limit, emails]
  );
  return rows.map((row) => ({ ...row, user_id: Number(row.user_id) }));
}

async function recordEvent(userId, provider, eventType, options = {}) {
  const { rows } = await pool.query(
    `INSERT INTO provider_connection_events
       (user_id, provider, event_type, scopes, import_run_id, details)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *`,
    [userId, provider, eventType, options.scopes || null, options.importRunId || null, JSON.stringify(options.details || {})]
  );
  return rows[0];
}

async function deleteConnection(userId, provider) {
  const { rows } = await pool.query(
    `DELETE FROM provider_connections WHERE user_id = $1 AND provider = $2 RETURNING id`,
    [userId, provider]
  );
  return rows[0] || null;
}

module.exports = {
  upsertConnection, getConnection, getConnectionMetadata, findUserIdByProviderUser,
  getProviderUserId, saveProviderUserId, forgetProviderUser, isLinkedToAnotherUser, listProviderUsers, updateTokens, listDueForRefresh, recordEvent, deleteConnection,
};
