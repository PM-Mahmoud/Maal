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

/** The member linked to a provider's own user id, or null when nobody or more than one is. */
async function findUserIdByProviderUser(provider, providerUserId) {
  const { rows } = await pool.query(
    `SELECT user_id FROM provider_connections WHERE provider = $1 AND provider_user_id = $2 LIMIT 2`,
    [provider, providerUserId]
  );
  return rows.length === 1 ? Number(rows[0].user_id) : null;
}

/** Whether another member's connection already uses this provider user id. */
async function isLinkedToAnotherUser(userId, provider, providerUserId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM provider_connections WHERE provider = $1 AND provider_user_id = $2 AND user_id <> $3 LIMIT 1`,
    [provider, providerUserId, userId]
  );
  return rows.length > 0;
}

/** Connections for the user, with the provider's own user id, to withdraw consents before erasure. */
async function listConnections(userId) {
  const { rows } = await pool.query(
    `SELECT provider, provider_user_id FROM provider_connections WHERE user_id = $1`,
    [userId]
  );
  return rows;
}

/**
 * Live connections with no import queued in the last `hours`, oldest first.
 * System use only (the daily refresh): it spans members on purpose.
 */
async function listDueForRefresh(provider, { hours = 20, limit = 100 } = {}) {
  const { rows } = await pool.query(
    `SELECT c.user_id, c.provider_user_id, u.email
       FROM provider_connections c
       JOIN users u ON u.id = c.user_id
       LEFT JOIN provider_connection_health h ON h.user_id = c.user_id AND h.provider = c.provider
      WHERE c.provider = $1 AND c.provider_user_id IS NOT NULL
        AND COALESCE(h.status, 'unknown') <> 'reauthorization_required'
        AND NOT EXISTS (
          SELECT 1 FROM import_runs r
           WHERE r.user_id = c.user_id AND r.provider = c.provider
             AND r.created_at > NOW() - make_interval(hours => $2))
      ORDER BY c.updated_at
      LIMIT $3`,
    [provider, hours, limit]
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
  isLinkedToAnotherUser, listConnections, listDueForRefresh, recordEvent, deleteConnection,
};
