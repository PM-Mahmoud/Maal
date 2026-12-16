#!/usr/bin/env node
'use strict';
// scripts/cleanup-old-build.js — one-off removal of data left by the old
// build, for every user (approved by Mahmoud, 16 Dec 2026, before public
// launch: all accounts are test accounts).
//
//   node scripts/cleanup-old-build.js                 counts only, changes nothing
//   node scripts/cleanup-old-build.js --apply --confirm=delete-old-build-data
//   add --everything to also clear ALL financial data for every user (see
//   below); Mahmoud asked for this on 16 Dec 2026 ("clean everything").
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
//      debt, HECS, income and monthly expenses).
//   4. Daily net-worth and per-account snapshot history, so charts restart
//      from the cleaned data.
// With --everything, every other table that has a user_id column is emptied
// too (accounts, holdings, transactions, goals, budgets, advisor chats,
// Vault, estate, reports and so on), except the tables in KEEP: sign-in,
// sessions, security, membership and usage, consents and feedback. The
// financial profile (user_profiles: onboarding answers, preferences, custom
// instructions) is deleted too, so members redo onboarding. Members keep
// their login and plan and start with an empty app.
// Prints counts only: no ids, names, emails or amounts. The users table is
// not touched. There is no backup step: Mahmoud chose not to keep this data.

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
            OR COALESCE(property_value, 0) <> 0 OR COALESCE(total_debt, 0) <> 0 OR COALESCE(hecs_balance, 0) <> 0
            OR COALESCE(annual_income, 0) <> 0 OR COALESCE(monthly_expenses, 0) <> 0`,
    set: `cash_savings = 0, super_balance = 0, investment_portfolio = 0, property_value = 0, total_debt = 0,
          hecs_balance = 0, annual_income = 0, monthly_expenses = 0` },
  { key: 'net_worth_snapshots', label: 'Daily net-worth snapshots', table: 'net_worth_snapshots', where: 'TRUE' },
  { key: 'account_snapshots', label: 'Daily per-account snapshots', table: 'account_net_worth_snapshots', where: 'TRUE' },
];

const CONFIRM = 'delete-old-build-data';

// Kept by --everything: identity, sign-in, security, plan and usage, consents,
// feedback and audit trails. Everything else with a user_id is financial or
// app content and is removed.
const KEEP = new Set([
  'users', 'session', 'user_otp_codes', 'otp_failure_events', 'security_events',
  'api_tokens', 'training_consents', 'usage_counters', 'feedback', 'partner_audit_events',
  'partner_consents', 'partner_usage_events', 'roadmap_items', 'roadmap_votes', 'household_members',
  'webhooks', 'webhook_deliveries', 'background_jobs', 'account_settings', 'notification_preferences',
  'referrals', 'referral_codes', 'referral_rewards', 'user_trials', 'trials', 'waitlist', 'waitlist_emails',
  'stripe_events', 'stripe_webhook_events', 'account_unlock_tokens', 'access_grants', 'households',
  'household_invites', 'activity_ledger', 'operational_alerts', '_migrations',
]);

const ident = (t) => `"${String(t).replace(/"/g, '""')}"`;

/** Tables --everything empties: every public table with a user_id column, minus KEEP. */
async function everythingTables(db) {
  const { rows } = await db.query(
    `SELECT DISTINCT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public' AND c.column_name = 'user_id' AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name`
  );
  return rows.map((r) => r.table_name).filter((t) => !KEEP.has(t));
}

async function tableExists(db, table) {
  const { rows } = await db.query('SELECT to_regclass($1) AS t', [`public.${table}`]);
  return !!rows[0].t;
}

/**
 * Count (and with apply, delete or clear) each step. Returns
 * [{ key, label, count, skipped? }]. With everything, then empties every
 * remaining table from everythingTables(). Deletes run under savepoints and
 * are retried in later passes, so foreign keys between those tables never
 * depend on a hand-kept order.
 */
async function run(db, { apply = false, everything = false } = {}) {
  const out = [];
  if (apply) {
    await db.query('BEGIN');
    // Lets the protected audit tables be emptied in this transaction only
    // (migration 1766500000000_erasure_trigger_bypass).
    await db.query("SELECT set_config('hellomaal.erasure_user', '*', true)");
  }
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
    if (everything) {
      let pending = await everythingTables(db);
      if (!apply) {
        for (const t of pending) {
          const n = Number((await db.query(`SELECT COUNT(*)::int AS n FROM ${ident(t)}`)).rows[0].n);
          out.push({ key: `all_${t}`, label: `All rows in ${t}`, count: n });
        }
      } else {
        while (pending.length) {
          const failed = [];
          for (const t of pending) {
            await db.query('SAVEPOINT cleanup_table');
            try {
              const n = (await db.query(`DELETE FROM ${ident(t)}`)).rowCount;
              await db.query('RELEASE SAVEPOINT cleanup_table');
              out.push({ key: `all_${t}`, label: `All rows in ${t}`, count: n });
            } catch (error) {
              await db.query('ROLLBACK TO SAVEPOINT cleanup_table');
              if (error.code !== '23503') throw error; // only a foreign key wait is retried
              failed.push(t);
            }
          }
          if (failed.length === pending.length) throw new Error(`Could not empty: ${failed.join(', ')}`);
          pending = failed;
        }
      }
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
  const everything = argv.includes('--everything');
  if (apply && !argv.includes(`--confirm=${CONFIRM}`)) {
    console.error(`Refusing to change data: add --confirm=${CONFIRM}.`);
    process.exitCode = 2;
    return;
  }
  const pool = require('../db/pool');
  const client = await pool.connect();
  try {
    const result = await run(client, { apply, everything });
    console.log(apply ? 'Removed or cleared (committed):' : 'Would remove or clear (nothing changed):');
    for (const r of result) {
      if (r.key.startsWith('all_') && !r.count) continue; // empty tables: no line
      console.log(`  ${r.label}: ${r.skipped ? 'table not present' : r.count}`);
    }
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

module.exports = { STEPS, CONFIRM, KEEP, run, main, everythingTables };
