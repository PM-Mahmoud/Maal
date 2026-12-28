// db/vault.js — Vault + uploaded bank-statement storage.
//
// Dual storage, chosen per-file at upload time:
//   - Object storage (Cloudflare R2 / S3-compatible) when services/storage.js is
//     configured. The row keeps a `storage_key`; `content` is NULL. This is the
//     default going forward and keeps file bytes out of Neon's transfer budget.
//   - Postgres `bytea` (`content`) as the fallback when object storage isn't
//     configured, and for every legacy row uploaded before this change.
//
// Reads transparently handle both, so no backfill is required — old files stay
// in bytea, new files go to object storage, and getFile() returns bytes either
// way. `extracted_text` always stays in Postgres (it's small text the advisor
// reads, not the raw file).

const { safeError } = require('../lib/safe-log');
const { pool } = require('./auth');
const storage = require('../services/storage');
const vaultCrypto = require('../services/vault-crypto');

// HEL-234: total Vault storage per user (VAULT_QUOTA_MB, default 500 MB).
function vaultQuotaBytes() {
  const mb = Number(process.env.VAULT_QUOTA_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 500) * 1024 * 1024;
}

class VaultQuotaError extends Error {
  constructor() {
    super('Your Vault is full. Delete some files to upload more.');
    this.code = 'VAULT_QUOTA';
    this.status = 413;
  }
}

async function addFile(userId, { kind, filename, mime, size, content, extractedText, folderId }) {
  const bytes = Number(size || 0);
  // Cheap early refusal, before any bytes go to object storage. The check that
  // counts is the one inside insertWithinQuota.
  if (await usedBytes(userId) + bytes > vaultQuotaBytes()) throw new VaultQuotaError();

  let storageKey = null;
  let dbContent = content;

  if (storage.isConfigured()) {
    // Bytes go to object storage; Postgres holds only the key + metadata.
    storageKey = storage.keyFor(userId, filename);
    await storage.putObject(storageKey, sealForStorage(content, storageKey), mime);
    dbContent = null;
  }

  const id = await insertWithinQuota(userId, bytes,
    [userId, kind || 'vault', filename, mime || null, size || 0, dbContent, storageKey, extractedText || null, folderId || null]);
  if (id !== null) return id;
  // Refused: no row counts this object towards the quota, so it must not stay.
  if (storageKey) {
    try { await storage.deleteObject(storageKey); }
    catch (e) { console.error('[vault] object cleanup after a refused upload failed:', safeError(e)); }
  }
  throw new VaultQuotaError();
}

// HEL-311: the bucket only ever holds ciphertext. Production refuses the upload
// rather than write a member's document in the clear; development without a key
// keeps working with plain objects (and says so).
function sealForStorage(content, storageKey) {
  if (vaultCrypto.isConfigured()) return vaultCrypto.encrypt(content, storageKey);
  if (vaultCrypto.isRequired()) {
    const err = new Error('VAULT_ENCRYPTION_KEY is not set: refusing to store a Vault file unencrypted');
    err.code = 'VAULT_ENCRYPTION_KEY_MISSING';
    throw err;
  }
  console.warn('[vault] VAULT_ENCRYPTION_KEY not set: storing the object unencrypted (development only)');
  return content;
}

// Quota check and insert as one step. A per-user transaction-scoped advisory
// lock serialises a user's uploads, so parallel ones cannot all read the same
// total and pass (the same pattern as createWebhook in db/extensibility.js).
// Runs after the object upload, so the lock and the connection are never held
// while bytes travel to storage. Returns null when the file does not fit.
async function insertWithinQuota(userId, bytes, values) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`vault:${userId}`]);
    const used = Number((await client.query(
      'SELECT COALESCE(SUM(size_bytes), 0) AS used FROM vault_files WHERE user_id = $1', [userId]
    )).rows[0].used);
    if (used + bytes > vaultQuotaBytes()) {
      await client.query('ROLLBACK');
      return null;
    }
    // folder_id is only kept when the folder is the member's own (the sub-select
    // is owner-scoped), so a foreign folder id quietly lands in My Documents.
    const r = await client.query(
      `INSERT INTO vault_files (user_id, kind, filename, mime, size_bytes, content, storage_key, extracted_text, folder_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT id FROM vault_folders WHERE id = $9 AND user_id = $1)) RETURNING id`,
      values
    );
    await client.query('COMMIT');
    return r.rows[0].id;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection already unusable */ }
    throw error;
  } finally {
    client.release();
  }
}

// Metadata only (no bytes) for listing. has_text flags whether Maal can read
// the document (i.e. text was successfully extracted on upload).
async function listFiles(userId, kind) {
  const r = await pool.query(
    `SELECT id, filename, mime, size_bytes, created_at, folder_id, figures_applied_at,
            (extracted_text IS NOT NULL AND length(extracted_text) > 0) AS has_text
       FROM vault_files WHERE user_id = $1 AND kind = $2
       ORDER BY created_at DESC`,
    [userId, kind || 'vault']
  );
  return r.rows;
}

// Returns { filename, mime, content } with `content` ALWAYS a Buffer, whether
// the file lives in object storage or bytea — so the download routes don't need
// to know or change. Returns null when the file doesn't exist or isn't owned by
// this user (ownership enforced in the SQL, matching the IDOR-safe pattern).
async function getFile(id, userId) {
  const r = await pool.query(
    `SELECT filename, mime, content, storage_key FROM vault_files WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  const row = r.rows[0];
  if (!row) return null;
  return { filename: row.filename, mime: row.mime, content: await readContent(row) };
}

// Bytes of a vault_files row ({ content, storage_key }), from bytea or object
// storage, decrypted. Shared with the collaboration download (HEL-311).
async function readContent(row) {
  if (!row.storage_key) return row.content;
  return vaultCrypto.decrypt(await storage.getObject(row.storage_key), row.storage_key);
}

// Extracted text for one document (used by the "Extract figures" flow).
async function getTextById(id, userId) {
  const r = await pool.query(
    `SELECT filename, extracted_text FROM vault_files WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return r.rows[0] || null;
}

// All readable Vault documents' text for a user, most recent first — fed into
// the Ask Maal context so the advisor can answer from them.
async function getReadableDocs(userId) {
  const r = await pool.query(
    `SELECT filename, extracted_text FROM vault_files
       WHERE user_id = $1 AND kind = 'vault'
         AND extracted_text IS NOT NULL AND length(extracted_text) > 0
       ORDER BY created_at DESC`,
    [userId]
  );
  return r.rows;
}

/** Which of these files the member still has, as a Set of string ids. */
async function existingIds(userId, ids) {
  const r = await pool.query('SELECT id FROM vault_files WHERE user_id = $1 AND id = ANY($2::bigint[])', [userId, ids]);
  return new Set(r.rows.map((x) => String(x.id)));
}

async function deleteFile(id, userId) {
  // Delete the row first (ownership-scoped), then remove the object-storage blob
  // only if that row actually existed and had a key. A failed blob delete is
  // logged, not fatal: the row is already gone so the file is inaccessible, and
  // an orphaned blob is harmless.
  const r = await pool.query(
    `DELETE FROM vault_files WHERE id = $1 AND user_id = $2 RETURNING storage_key`,
    [id, userId]
  );
  const key = r.rows[0] && r.rows[0].storage_key;
  if (key) {
    try { await storage.deleteObject(key); }
    catch (e) { console.error('[vault] object delete failed (row already removed):', safeError(e)); }
  }
}

// ─── Folders (Vault page, migration 1766000000000) ─────────────────────────
// "My Documents" is not a row: it is every file with folder_id NULL.

async function listFolders(userId) {
  const r = await pool.query(
    `SELECT id, name, created_at FROM vault_folders WHERE user_id = $1 ORDER BY created_at, id`,
    [userId]
  );
  return r.rows;
}

class VaultFolderNameTaken extends Error {
  constructor() { super('You already have a folder with that name.'); this.code = 'VAULT_FOLDER_TAKEN'; this.status = 409; }
}

const isUniqueViolation = (e) => e && e.code === '23505';

async function createFolder(userId, name) {
  try {
    const r = await pool.query(
      `INSERT INTO vault_folders (user_id, name) VALUES ($1, $2) RETURNING id, name, created_at`,
      [userId, name]
    );
    return r.rows[0];
  } catch (e) {
    if (isUniqueViolation(e)) throw new VaultFolderNameTaken();
    throw e;
  }
}

async function renameFolder(id, userId, name) {
  try {
    const r = await pool.query(
      `UPDATE vault_folders SET name = $3 WHERE id = $1 AND user_id = $2 RETURNING id, name, created_at`,
      [id, userId, name]
    );
    return r.rows[0] || null;
  } catch (e) {
    if (isUniqueViolation(e)) throw new VaultFolderNameTaken();
    throw e;
  }
}

// Files move to My Documents first (owner-scoped), then the folder goes. The
// FK's ON DELETE SET NULL would do the same; doing it explicitly keeps the
// count for the toast and never depends on the constraint.
async function deleteFolder(id, userId) {
  const moved = await pool.query(
    `UPDATE vault_files SET folder_id = NULL WHERE folder_id = $1 AND user_id = $2`,
    [id, userId]
  );
  const r = await pool.query(
    `DELETE FROM vault_folders WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return r.rows[0] ? { moved: moved.rowCount || 0 } : null;
}

// Rename / move / mark figures applied. Only the fields given change. A
// folderId of null moves the file to My Documents; any other folder must be
// the member's own or nothing changes (returns null → 404).
async function updateFile(id, userId, { filename, folderId, figuresApplied } = {}) {
  const sets = [];
  const params = [id, userId];
  if (filename !== undefined) { params.push(filename); sets.push(`filename = $${params.length}`); }
  if (folderId !== undefined) {
    if (folderId === null) sets.push('folder_id = NULL');
    else {
      const f = await pool.query(`SELECT id FROM vault_folders WHERE id = $1 AND user_id = $2`, [folderId, userId]);
      if (!f.rows[0]) return null;
      params.push(folderId); sets.push(`folder_id = $${params.length}`);
    }
  }
  if (figuresApplied !== undefined) sets.push(figuresApplied ? 'figures_applied_at = NOW()' : 'figures_applied_at = NULL');
  if (!sets.length) return null;
  const r = await pool.query(
    `UPDATE vault_files SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2 AND kind = 'vault'
     RETURNING id, filename, mime, size_bytes, created_at, folder_id, figures_applied_at,
               (extracted_text IS NOT NULL AND length(extracted_text) > 0) AS has_text`,
    params
  );
  return r.rows[0] || null;
}

// Total bytes the member is using against the quota (HEL-234).
async function usedBytes(userId) {
  const r = await pool.query('SELECT COALESCE(SUM(size_bytes), 0) AS used FROM vault_files WHERE user_id = $1', [userId]);
  return Number(r.rows[0].used) || 0;
}

module.exports = { existingIds, listFolders, createFolder, renameFolder, deleteFolder, updateFile, usedBytes, VaultFolderNameTaken, addFile, listFiles, getFile, readContent, getTextById, getReadableDocs, deleteFile, VaultQuotaError, vaultQuotaBytes };
