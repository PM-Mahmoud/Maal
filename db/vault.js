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
  const used = Number((await pool.query(
    'SELECT COALESCE(SUM(size_bytes), 0) AS used FROM vault_files WHERE user_id = $1', [userId]
  )).rows[0].used);
  if (used + Number(size || 0) > vaultQuotaBytes()) throw new VaultQuotaError();

  let storageKey = null;
  let dbContent = content;

  if (storage.isConfigured()) {
    // Bytes go to object storage; Postgres holds only the key + metadata.
    storageKey = storage.keyFor(userId, filename);
    await storage.putObject(storageKey, content, mime);
    dbContent = null;
  }

  // folder_id is only kept when the folder is the member's own (the sub-select
  // is owner-scoped), so a foreign folder id quietly lands in My Documents.
  const r = folderId
    ? await pool.query(
      `INSERT INTO vault_files (user_id, kind, filename, mime, size_bytes, content, storage_key, extracted_text, folder_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, (SELECT id FROM vault_folders WHERE id = $9 AND user_id = $1)) RETURNING id`,
      [userId, kind || 'vault', filename, mime || null, size || 0, dbContent, storageKey, extractedText || null, folderId]
    )
    : await pool.query(
      `INSERT INTO vault_files (user_id, kind, filename, mime, size_bytes, content, storage_key, extracted_text)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [userId, kind || 'vault', filename, mime || null, size || 0, dbContent, storageKey, extractedText || null]
    );
  return r.rows[0].id;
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
  if (row.storage_key) {
    const content = await storage.getObject(row.storage_key);
    return { filename: row.filename, mime: row.mime, content };
  }
  return { filename: row.filename, mime: row.mime, content: row.content };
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

module.exports = { listFolders, createFolder, renameFolder, deleteFolder, updateFile, usedBytes, VaultFolderNameTaken, addFile, listFiles, getFile, getTextById, getReadableDocs, deleteFile, VaultQuotaError, vaultQuotaBytes };
