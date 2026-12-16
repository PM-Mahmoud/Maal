'use strict';
// Deterministic tests for scripts/cleanup-old-build.js with a stub client (no database).
const assert = require('assert');
const { STEPS, run, main } = require('../scripts/cleanup-old-build');

function stub({ missing = [], failOn = null } = {}) {
  const sql = [];
  return {
    sql,
    query: async (text, params) => {
      sql.push(text);
      if (text.startsWith('SELECT to_regclass')) return { rows: [{ t: missing.includes(params[0].replace('public.', '')) ? null : params[0] }] };
      if (failOn && text.includes(failOn)) throw new Error('boom');
      if (text.startsWith('SELECT COUNT')) return { rows: [{ n: 2 }] };
      return { rowCount: 3, rows: [] };
    },
  };
}

(async () => {
  // Dry run: counts only, no transaction, no writes.
  const dry = stub({ missing: ['import_runs'] });
  const counts = await run(dry);
  assert.equal(counts.length, STEPS.length);
  assert.ok(dry.sql.every((q) => !/^(DELETE|UPDATE|BEGIN|COMMIT)/.test(q)));
  assert.deepEqual(counts.find((c) => c.key === 'bankfeed_import_runs'), { key: 'bankfeed_import_runs', label: 'Bank-feed import runs', count: 0, skipped: true });
  assert.equal(counts.find((c) => c.key === 'bankfeed_transactions').count, 2);

  // Apply: one transaction, deletes and the profile update, then commit.
  const live = stub();
  const done = await run(live, { apply: true });
  assert.equal(live.sql[0], 'BEGIN');
  assert.equal(live.sql[live.sql.length - 1], 'COMMIT');
  assert.ok(live.sql.some((q) => q.startsWith('DELETE FROM transactions WHERE basiq_id IS NOT NULL')));
  assert.ok(live.sql.some((q) => q.startsWith('UPDATE user_profiles SET')));
  assert.ok(!live.sql.some((q) => /\busers\b/.test(q.replace(/user_profiles|user_id/g, ''))), 'users table untouched');
  assert.ok(!live.sql.some((q) => /hecs_balance/.test(q)), 'HECS kept');
  assert.ok(done.every((d) => d.count === 3));

  // A failure rolls everything back.
  const bad = stub({ failOn: 'DELETE FROM debts' });
  await assert.rejects(run(bad, { apply: true }), /boom/);
  assert.equal(bad.sql[bad.sql.length - 1], 'ROLLBACK');
  assert.ok(!bad.sql.includes('COMMIT'));

  // --apply without the confirm phrase changes nothing and never opens the pool.
  const err = console.error; console.error = () => {};
  try { await main(['--apply']); } finally { console.error = err; }
  assert.equal(process.exitCode, 2);
  process.exitCode = 0;

  console.log('cleanup-old-build tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
