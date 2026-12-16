'use strict';
// Deterministic tests for lib/data-reset.js and services/data-reset.js (no database or bucket).
const assert = require('assert');
const { KEEP, isResetConfirmed, resetTables, emptyTables } = require('../lib/data-reset');
const { resetUserData } = require('../services/data-reset');

const quiet = { error() {}, log() {} };

function fakePool({ tables = ['goals', 'budgets', 'users', 'session', 'security_events', 'vault_files', 'user_profiles'], keys = [], fkFirst = null, failOn = null } = {}) {
  const sql = [];
  let fkTried = false;
  const client = {
    async query(text, params) {
      sql.push({ text, params });
      if (text.includes('information_schema.columns')) return { rows: tables.map((table_name) => ({ table_name })) };
      if (fkFirst && text.startsWith(`DELETE FROM "${fkFirst}"`) && !fkTried) { fkTried = true; const e = new Error('fk'); e.code = '23503'; throw e; }
      if (failOn && text.startsWith(`DELETE FROM "${failOn}"`)) throw new Error('boom');
      if (text.startsWith('DELETE')) return { rowCount: 2, rows: [] };
      return { rows: [], rowCount: 0 };
    },
    release() { sql.push({ text: 'RELEASE CLIENT' }); },
  };
  return {
    sql,
    async query(text, params) {
      sql.push({ text, params });
      if (/FROM vault_files/.test(text)) return { rows: keys.map((k) => ({ storage_key: k })) };
      throw new Error('unexpected pool SQL: ' + text);
    },
    async connect() { return client; },
  };
}

(async () => {
  assert.ok(isResetConfirmed(' delete my account '), 'typed in lower case, as the member is told');
  assert.ok(isResetConfirmed('DELETE MY ACCOUNT'));
  assert.ok(!isResetConfirmed('reset my data'));
  assert.ok(!isResetConfirmed('delete my'));
  assert.ok(!isResetConfirmed(''));
  for (const t of ['users', 'session', 'security_events', 'user_trials', 'training_consents']) assert.ok(KEEP.has(t), t);
  for (const t of ['goals', 'budgets', 'transactions', 'user_profiles', 'vault_files', 'cash_accounts']) assert.ok(!KEEP.has(t), t);

  // Reset empties this user's rows in every non-kept table, in one transaction.
  const pool = fakePool({ fkFirst: 'goals' });
  const r = await resetUserData(7, { pool, storage: null, log: quiet });
  assert.deepEqual(r, { reset: true, rows: 8, tables: 4, filesRemoved: 0 });
  const texts = pool.sql.map((q) => q.text);
  assert.ok(texts.includes('BEGIN') && texts.includes('COMMIT'));
  const deletes = pool.sql.filter((q) => q.text.startsWith('DELETE'));
  assert.ok(deletes.every((q) => /WHERE user_id = \$1$/.test(q.text) && q.params[0] === 7), 'scoped to the user');
  assert.ok(!deletes.some((q) => /"(users|session|security_events)"/.test(q.text)), 'kept tables untouched');
  assert.ok(texts.includes('ROLLBACK TO SAVEPOINT reset_table'), 'FK wait retried');
  const erasure = pool.sql.find((q) => q.text.includes('hellomaal_begin_erasure'));
  assert.deepEqual(erasure.params, [7], 'erasure is logged for this user only');
  assert.ok(texts.indexOf(erasure.text) > texts.indexOf('BEGIN'), 'set inside the transaction');

  // Vault objects go first; a storage failure resets nothing.
  const removed = [];
  const withFiles = fakePool({ keys: ['a', 'b'] });
  const ok = await resetUserData(7, { pool: withFiles, storage: { deleteObject: async (k) => removed.push(k) }, log: quiet });
  assert.equal(ok.filesRemoved, 2);
  assert.deepEqual(removed, ['a', 'b']);
  const noBucket = fakePool({ keys: ['a'] });
  await assert.rejects(resetUserData(7, { pool: noBucket, storage: null, log: quiet }), (e) => e.code === 'storage_delete_failed');
  assert.ok(!noBucket.sql.some((q) => q.text === 'BEGIN'));
  const badBucket = fakePool({ keys: ['a'] });
  await assert.rejects(resetUserData(7, { pool: badBucket, storage: { deleteObject: async () => { throw new Error('x'); } }, log: quiet }), (e) => e.code === 'storage_delete_failed');

  // Any other failure rolls back the whole reset.
  const broken = fakePool({ failOn: 'budgets' });
  await assert.rejects(resetUserData(7, { pool: broken, storage: null, log: quiet }), /boom/);
  assert.ok(broken.sql.some((q) => q.text === 'ROLLBACK') && !broken.sql.some((q) => q.text === 'COMMIT'));

  await assert.rejects(resetUserData('x', { pool: fakePool(), storage: null, log: quiet }), /Invalid user id/);

  // emptyTables gives up when a foreign key never clears.
  const stuck = { async query(text) { if (text.startsWith('DELETE')) { const e = new Error('fk'); e.code = '23503'; throw e; } return { rows: [] }; } };
  await assert.rejects(emptyTables(stuck, ['a', 'b'], 1), /Could not empty: a, b/);
  assert.deepEqual(await resetTables({ query: async () => ({ rows: [{ table_name: 'users' }, { table_name: 'goals' }] }) }), ['goals']);

  console.log('data-reset tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
