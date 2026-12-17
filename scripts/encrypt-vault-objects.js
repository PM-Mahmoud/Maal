#!/usr/bin/env node
'use strict';
// scripts/encrypt-vault-objects.js — HEL-311: encrypt Vault objects that were
// stored in the clear before app-side encryption, and re-encrypt objects
// written under VAULT_ENCRYPTION_KEY_PREVIOUS after a key rotation.
//
//   node scripts/encrypt-vault-objects.js           counts only, changes nothing
//   node scripts/encrypt-vault-objects.js --apply   rewrites each object in place
//
// Needs DATABASE_URL, the STORAGE_* vars and VAULT_ENCRYPTION_KEY (plus
// VAULT_ENCRYPTION_KEY_PREVIOUS when rotating). Run it on the host, where the
// production env vars live. Each object is read, checked, sealed and written
// back to the same key, so a crash part way leaves every object either old or
// new, and both still open. A file deleted during the run is not written back.
// Prints counts only: no ids, names or keys.

const storage = require('../services/storage');
const vaultCrypto = require('../services/vault-crypto');

// Pure core, so test/vault-crypto.test.js can run it against an in-memory store.
async function run({ objects, store, apply, stillExists = async () => true, log = () => {} }) {
  const counts = { objects: objects.length, alreadyCurrent: 0, toEncrypt: 0, encrypted: 0, skippedDeleted: 0, failed: 0 };
  for (const [i, { key, mime }] of objects.entries()) {
    try {
      const body = await store.getObject(key);
      if (!vaultCrypto.needsRotation(body)) { counts.alreadyCurrent += 1; continue; }
      counts.toEncrypt += 1;
      if (!apply) continue;
      const plain = vaultCrypto.decrypt(body, key, { allowPlain: true });
      const sealed = vaultCrypto.encrypt(plain, key);
      // Round-trip before overwriting: never replace a readable object with an unreadable one.
      if (!vaultCrypto.decrypt(sealed, key).equals(plain)) throw new Error('round-trip mismatch');
      // A member may have deleted the file since the list was read: writing now
      // would bring the object back after their deletion.
      if (!(await stillExists(key))) { counts.skippedDeleted += 1; continue; }
      await store.putObject(key, sealed, mime);
      counts.encrypted += 1;
    } catch (e) {
      counts.failed += 1;
      log(`object ${i + 1} of ${objects.length} failed: ${e.message}`);
    }
  }
  return counts;
}

async function main() {
  const apply = process.argv.includes('--apply');
  if (!storage.isConfigured()) throw new Error('STORAGE_* vars are not set');
  if (!vaultCrypto.isConfigured()) throw new Error('VAULT_ENCRYPTION_KEY is not set');
  const { pool } = require('../db/auth');
  try {
    const r = await pool.query('SELECT storage_key, mime FROM vault_files WHERE storage_key IS NOT NULL ORDER BY id');
    const objects = r.rows.map((row) => ({ key: row.storage_key, mime: row.mime }));
    const stillExists = async (key) => (await pool.query(
      'SELECT 1 FROM vault_files WHERE storage_key = $1', [key])).rowCount > 0;
    const counts = await run({ objects, store: storage, apply, stillExists, log: (m) => console.error(m) });
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...counts }, null, 2));
    if (counts.failed) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { run };
