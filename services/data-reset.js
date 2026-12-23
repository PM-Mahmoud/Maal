'use strict';
// services/data-reset.js — Settings › Reset all my data
// (POST /api/account/reset in routes/auth.js, after session + typed
// confirmation checks).
//
// Removes the member's financial and app content (lib/data-reset.js decides
// which tables) and keeps their login, membership, consents and security
// history, so they start again from onboarding. Unlike Delete account, the
// membership is NOT cancelled: they keep paying for and using HelloMaal.
//
//   1. Bank consents are withdrawn at the provider, then Vault files held in
//      object storage are removed. If either fails we stop and delete nothing,
//      so no consent or document is orphaned.
//   2. Every reset table is emptied for the user in ONE transaction: all or
//      nothing.
// Dependencies are injected so test/data-reset.test.js runs without a
// database or bucket. Logs counts only, never user data.

const { safeError } = require('../lib/safe-log');
const { resetTables, emptyTables } = require('../lib/data-reset');

function defaultDeps() {
  const storage = require('./storage');
  return { pool: require('../db/pool'), storage: storage.isConfigured() ? storage : null, revokeBankConsents: require('./bankfeed-consents').revokeAllConsents };
}

async function resetUserData(userId, deps) {
  const { pool, storage, revokeBankConsents, log = console } = deps || defaultDeps();
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Invalid user id');

  // ── 1. Vault files in object storage, before their rows go ────────────────
  const { rows: fileRows } = await pool.query(
    'SELECT storage_key FROM vault_files WHERE user_id = $1 AND storage_key IS NOT NULL', [id]
  );
  if (fileRows.length && !storage) {
    log.error(`[data-reset] ${fileRows.length} stored file(s) but object storage is unavailable; nothing reset`);
    const err = new Error('Stored documents could not be removed');
    err.code = 'storage_delete_failed';
    throw err;
  }
  if (revokeBankConsents) await revokeBankConsents(id);
  let filesRemoved = 0;
  if (fileRows.length) {
    let failed = 0;
    for (const { storage_key: key } of fileRows) {
      try { await storage.deleteObject(key); filesRemoved += 1; } catch { failed += 1; }
    }
    if (failed) {
      log.error(`[data-reset] ${failed} stored file(s) could not be removed; nothing reset`);
      const err = new Error('Stored documents could not be removed');
      err.code = 'storage_delete_failed';
      throw err;
    }
  }

  // ── 2. Empty every reset table for this user, all or nothing ──────────────
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const removed = await emptyTables(client, await resetTables(client), id);
    await client.query('COMMIT');
    const rows = removed.reduce((n, r) => n + r.count, 0);
    return { reset: true, rows, tables: removed.filter((r) => r.count).length, filesRemoved };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    log.error('[data-reset] reset failed; nothing reset:', safeError(error));
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { resetUserData };
