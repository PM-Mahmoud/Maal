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
  assert.equal(live.sql[1], 'SELECT hellomaal_begin_erasure(NULL)', 'erasure goes through the dedicated function');
  assert.equal(live.sql[live.sql.length - 1], 'COMMIT');
  assert.ok(live.sql.some((q) => q.startsWith('DELETE FROM transactions WHERE basiq_id IS NOT NULL')));
  assert.ok(live.sql.some((q) => q.startsWith('UPDATE user_profiles SET')));
  assert.ok(!live.sql.some((q) => /\busers\b/.test(q.replace(/user_profiles|user_id/g, ''))), 'users table untouched');
  assert.ok(live.sql.some((q) => /hecs_balance = 0/.test(q)), 'HECS cleared');
  assert.ok(done.every((d) => d.count === 3));

  // A failure rolls everything back.
  const bad = stub({ failOn: 'DELETE FROM debts' });
  await assert.rejects(run(bad, { apply: true }), /boom/);
  assert.equal(bad.sql[bad.sql.length - 1], 'ROLLBACK');
  assert.ok(!bad.sql.includes('COMMIT'));

  // --everything: every user_id table except KEEP is emptied; a foreign-key
  // wait is retried in a later pass under a savepoint.
  const all = stub();
  let goalsTries = 0;
  const base = all.query;
  all.query = async (text, params) => {
    if (text.includes('information_schema.columns')) { all.sql.push(text); return { rows: ['users', 'session', 'user_profiles', 'goals', 'budgets', 'vault_files'].map((table_name) => ({ table_name })) }; }
    if (text === 'DELETE FROM "goals"' && goalsTries++ === 0) { all.sql.push(text); const e = new Error('fk'); e.code = '23503'; throw e; }
    return base(text, params);
  };
  const wiped = await run(all, { apply: true, everything: true });
  const emptied = wiped.filter((w) => w.key.startsWith('all_')).map((w) => w.key);
  assert.deepEqual(emptied.sort(), ['all_budgets', 'all_goals', 'all_user_profiles', 'all_vault_files']);
  assert.ok(!all.sql.some((q) => /DELETE FROM "(users|session)"/.test(q)), 'kept tables untouched');
  assert.ok(all.sql.includes('ROLLBACK TO SAVEPOINT reset_table'));
  assert.equal(all.sql[all.sql.length - 1], 'COMMIT');
  // Dry run of --everything counts and writes nothing.
  const allDry = stub();
  const bq = allDry.query;
  allDry.query = async (text, params) => (text.includes('information_schema.columns')
    ? (allDry.sql.push(text), { rows: [{ table_name: 'goals' }, { table_name: 'users' }] }) : bq(text, params));
  const dryAll = await run(allDry, { everything: true });
  assert.deepEqual(dryAll.filter((w) => w.key.startsWith('all_')).map((w) => [w.key, w.count]), [['all_goals', 2]]);
  assert.ok(allDry.sql.every((q) => !/^(DELETE|UPDATE|BEGIN|COMMIT|SAVEPOINT)/.test(q)));
  // Non-FK errors are not swallowed.
  const hard = stub({ failOn: 'DELETE FROM "budgets"' });
  const hq = hard.query;
  hard.query = async (text, params) => (text.includes('information_schema.columns')
    ? { rows: [{ table_name: 'budgets' }] } : hq(text, params));
  await assert.rejects(run(hard, { apply: true, everything: true }), /boom/);
  assert.equal(hard.sql[hard.sql.length - 1], 'ROLLBACK');

  // --bankfeed-only: only the retired bank-feed steps plus the Basiq user id,
  // nothing else (no investments, profiles or snapshots).
  const feedDry = stub();
  const feedCounts = await run(feedDry, { bankfeedOnly: true });
  assert.ok(feedCounts.every((c) => c.key.startsWith('bankfeed_')));
  assert.ok(feedCounts.some((c) => c.key === 'bankfeed_users_basiq_ref'));
  assert.ok(feedDry.sql.every((q) => !/^(DELETE|UPDATE|BEGIN|COMMIT)/.test(q)), 'dry run writes nothing');
  const feed = stub();
  await run(feed, { apply: true, bankfeedOnly: true });
  assert.ok(feed.sql.some((q) => q === 'UPDATE users SET basiq_user_id = NULL WHERE basiq_user_id IS NOT NULL'));
  assert.ok(!feed.sql.some((q) => /user_profiles|net_worth_snapshots|invest_manual_holdings/.test(q)), 'other steps skipped');
  assert.ok(!feed.sql.some((q) => /^(ALTER|DROP)/.test(q)), 'no schema change');
  assert.equal(feed.sql[feed.sql.length - 1], 'COMMIT');
  await assert.rejects(run(stub(), { bankfeedOnly: true, everything: true }), /cannot be combined/);

  // --apply without the confirm phrase changes nothing and never opens the pool.
  const err = console.error; console.error = () => {};
  try { await main(['--apply']); } finally { console.error = err; }
  assert.equal(process.exitCode, 2);
  process.exitCode = 0;

  console.log('cleanup-old-build tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
