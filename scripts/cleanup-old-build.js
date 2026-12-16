#!/usr/bin/env node
'use strict';
// scripts/cleanup-old-build.js — one-off removal of data left by the old
// build, for every user (approved by Mahmoud, 16 Dec 2026, before public
// launch: all accounts are test accounts).
//
//   node scripts/cleanup-old-build.js                 counts only, changes nothing
//   node scripts/cleanup-old-build.js --apply --confirm=delete-old-build-data
//
// Removes, in ONE transaction (all or nothing):
//   1. Data from the retired bank feeds (source / provider 'basiq' or
//      'lunchflow'): their transactions (basiq_id set), linked accounts, asset
//      rows, canonical accounts, provider connections, sync cursors, import
//      runs and per-account preferences.
//   2. Investments saved by the old manual asset forms (source manual, no
//      invest_manual_holdings detail row).
//   3. Old onboarding totals on user_profiles that net worth falls back to
//      when an asset table is empty (cash, super, investments, property,
//      debt). HECS is left alone: it is still entered on the profile.
//   4. Daily net-worth and per-account snapshot history, so charts restart
//      from the cleaned data.
// Prints counts only: no ids, names, emails or amounts. Take a database
// backup first. The users table is not touched.

const STEPS = [
  { key: 'bankfeed_transactions', label: 'Bank-feed transactions', table: 'transactions',
    where: 'basiq_id IS NOT NULL' },
  { key: 'bankfeed_linked_accounts', label: 'Bank-feed linked accounts', table: 'linked_accounts',
    where: 'TRUE' },
  ...['cash_accounts', 'investments', 'debts', 'super_accounts', 'properties'].map((table) => ({
    key: `bankfeed_${table}`, label: `Bank-feed rows in ${table}`, table,
    where: "source IN ('basiq', 'lunchflow')",
  })),
  { key: 'bankfeed_financial_accounts', label: 'Bank-feed canonical accounts', table: 'financial_accounts',
    where: "source IN ('basiq', 'lunchflow')" },
  { key: 'bankfeed_provider_connections', label: 'Bank-feed connections', table: 'provider_connections',
    where: "provider IN ('basiq', 'lunchflow')" },
  { key: 'bankfeed_sync_cursors', label: 'Bank-feed sync cursors', table: 'transaction_sync_cursors',
    where: 'TRUE' },
  { key: 'bankfeed_import_runs', label: 'Bank-feed import runs', table: 'import_runs',
    where: "provider IN ('basiq', 'lunchflow')" },
  { key: 'bankfeed_account_preferences', label: 'Bank-feed account preferences', table: 'account_preferences',
    where: "account_key LIKE 'basiq:%' OR account_key LIKE 'lunchflow:%'" },
  { key: 'old_form_investments', label: 'Investments from the old manual forms', table: 'investments',
    where: `COALESCE(source, 'manual') = 'manual'
            AND NOT EXISTS (SELECT 1 FROM invest_manual_holdings m WHERE m.investment_id = investments.id)` },
  { key: 'profile_totals', label: 'Profiles with old onboarding totals', table: 'user_profiles', update: true,
    where: `COALESCE(cash_savings, 0) <> 0 OR COALESCE(super_balance, 0) <> 0 OR COALESCE(investment_portfolio, 0) <> 0
            OR COALESCE(property_value, 0) <> 0 OR COALESCE(total_debt, 0) <> 0`,
    set: 'cash_savings = 0, super_balance = 0, investment_portfolio = 0, property_value = 0, total_debt = 0' },
  { key: 'net_worth_snapshots', label: 'Daily net-worth snapshots', table: 'net_worth_snapshots', where: 'TRUE' },
  { key: 'account_snapshots', label: 'Daily per-account snapshots', table: 'account_net_worth_snapshots', where: 'TRUE' },
];

const CONFIRM = 'delete-old-build-data';

async function tableExists(db, table) {
  const { rows } = await db.query('SELECT to_regclass($1) AS t', [`public.${table}`]);
  return !!rows[0].t;
}

/** Count (and with apply, delete or clear) each step. Returns [{ key, label, count, skipped? }]. */
async function run(db, { apply = false } = {}) {
  const out = [];
  if (apply) await db.query('BEGIN');
  try {
    for (const s of STEPS) {
      if (!(await tableExists(db, s.table))) { out.push({ key: s.key, label: s.label, count: 0, skipped: true }); continue; }
      let count;
      if (!apply) {
        count = Number((await db.query(`SELECT COUNT(*)::int AS n FROM ${s.table} WHERE ${s.where}`)).rows[0].n);
      } else if (s.update) {
        count = (await db.query(`UPDATE ${s.table} SET ${s.set} WHERE ${s.where}`)).rowCount;
      } else {
        count = (await db.query(`DELETE FROM ${s.table} WHERE ${s.where}`)).rowCount;
      }
      out.push({ key: s.key, label: s.label, count });
    }
    if (apply) await db.query('COMMIT');
  } catch (error) {
    if (apply) await db.query('ROLLBACK');
    throw error;
  }
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const apply = argv.includes('--apply');
  if (apply && !argv.includes(`--confirm=${CONFIRM}`)) {
    console.error(`Refusing to change data: add --confirm=${CONFIRM} after taking a backup.`);
    process.exitCode = 2;
    return;
  }
  const pool = require('../db/pool');
  const client = await pool.connect();
  try {
    const result = await run(client, { apply });
    console.log(apply ? 'Removed or cleared (committed):' : 'Would remove or clear (nothing changed):');
    for (const r of result) console.log(`  ${r.label}: ${r.skipped ? 'table not present' : r.count}`);
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error('Cleanup failed, nothing was changed:', require('../lib/safe-log').safeError(e));
    process.exitCode = 1;
  });
}

module.exports = { STEPS, CONFIRM, run, main };
