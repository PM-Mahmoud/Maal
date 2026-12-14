#!/usr/bin/env node
'use strict';
// Seeds the sample member Alex Morgan for local Docker (launch plan Stage 0).
//
// Runs from docker/start.sh after migrations. It only writes when
// SEED_SAMPLE_MEMBER=true and NODE_ENV is not production, and it refuses any
// database that is not the local Compose one, so it can never touch Neon.
// Re-running is safe: an existing sample member is left as it is.
//
//   Sign in: alex.morgan@example.com / HelloMaal-demo-1
//
// Figures are sample data for design review, not real people or accounts.

const bcrypt = require('bcryptjs');

const EMAIL = 'alex.morgan@example.com';
const PASSWORD = 'HelloMaal-demo-1';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'db', 'postgres']);

function allowed(env = process.env) {
  if (env.SEED_SAMPLE_MEMBER !== 'true') return { ok: false, why: 'SEED_SAMPLE_MEMBER is not true' };
  if (env.NODE_ENV === 'production') return { ok: false, why: 'NODE_ENV is production' };
  let host = '';
  try { host = new URL(env.DATABASE_URL).hostname; } catch { /* handled below */ }
  if (!LOCAL_HOSTS.has(host)) return { ok: false, why: 'DATABASE_URL is not a local database' };
  return { ok: true };
}

// Deterministic spending for the last ~60 days (negative = money out).
const MERCHANTS = [
  ['Woolworths Surry Hills', -142.35, 6],
  ['Coles Central', -88.9, 9],
  ['Opal Travel', -42.0, 7],
  ['Single O Cafe', -6.5, 2],
  ['Sydney Water', -96.4, 30],
  ['Electricity bill', -131.2, 30],
  ['Spotify', -13.99, 30],
  ['Netflix', -18.99, 30],
  ['Anytime Fitness', -24.95, 14],
  ['Chemist Warehouse', -31.6, 18],
  ['Uber Eats', -38.75, 8],
  ['Bunnings Alexandria', -64.2, 21],
];

function buildTransactions(today = new Date()) {
  const rows = [];
  const day = 24 * 60 * 60 * 1000;
  for (let d = 0; d < 60; d++) {
    const date = new Date(today.getTime() - d * day).toISOString().slice(0, 10);
    MERCHANTS.forEach(([name, amount, every], i) => {
      if ((d + i) % every === 0) rows.push({ description: name, amount, date });
    });
    if (d % 14 === 3) rows.push({ description: 'Salary Harbour Health Pty Ltd', amount: 3840.0, date });
    if (d % 30 === 1) rows.push({ description: 'Rent Surry Hills', amount: -2600.0, date });
  }
  return rows;
}

async function seed(pool) {
  const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1)', [EMAIL]);
  if (existing.rows.length) {
    console.log('[seed] Sample member already exists; nothing to do.');
    return { created: false, userId: existing.rows[0].id };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const hash = await bcrypt.hash(PASSWORD, 10);
    const { rows: [user] } = await client.query(
      `INSERT INTO users (email, name, password_hash, email_verified, provider)
       VALUES ($1, $2, $3, true, 'credentials') RETURNING id`,
      [EMAIL, 'Alex Morgan', hash]
    );
    const userId = user.id;

    await client.query(
      `INSERT INTO user_profiles (user_id, profession, annual_income, super_balance, hecs_balance,
         cash_savings, monthly_expenses, retirement_age, completed_onboarding, onboarding_data)
       VALUES ($1, 'Physiotherapist', 118000, 96400, 14200, 23950, 5200, 65, true, $2)`,
      [userId, JSON.stringify({ first_name: 'Alex', partner_name: 'Sam Morgan', suburb: 'Surry Hills', state: 'NSW', sample: true })]
    );

    await client.query(
      `INSERT INTO user_trials (user_id, started_at, ends_at)
       VALUES ($1, NOW(), NOW() + INTERVAL '14 days') ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const { rows: [everyday] } = await client.query(
      `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source)
       VALUES ($1, 'Everyday', 'Commonwealth Bank', 'transaction', 4950, 'AUD', 'manual') RETURNING id`,
      [userId]
    );
    await client.query(
      `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source)
       VALUES ($1, 'Online saver', 'ING', 'savings', 19000, 'AUD', 'manual')`,
      [userId]
    );
    await client.query(
      `INSERT INTO super_accounts (user_id, label, fund_name, balance, employer_contrib, source)
       VALUES ($1, 'Super', 'Industry super fund', 96400, 13570, 'manual')`,
      [userId]
    );
    await client.query(
      `INSERT INTO investments (user_id, name, kind, ticker, units, value, cost_basis, currency, source)
       VALUES ($1, 'Australian shares ETF', 'etf', 'VAS', 540, 54082, 47900, 'AUD', 'manual'),
              ($1, 'Global sustainability ETF', 'etf', 'ETHI', 1700, 26000, 22400, 'AUD', 'manual')`,
      [userId]
    );
    await client.query(
      `INSERT INTO debts (user_id, label, kind, balance, interest_rate, min_payment, source)
       VALUES ($1, 'HECS-HELP', 'hecs', 14200, 0, 0, 'manual')`,
      [userId]
    );
    await client.query(
      `INSERT INTO goals (user_id, name, category, description, source_type, target_kind,
         target_amount, current_amount, target_date, type, target, current)
       VALUES ($1, 'Emergency fund', 'Save', 'Three months of expenses', 'manual', 'amount', 15600, 11200, CURRENT_DATE + 180, 'Save', 15600, 11200),
              ($1, 'Home deposit', 'Save', 'Deposit for a first home', 'manual', 'amount', 120000, 42000, CURRENT_DATE + 1095, 'Save', 120000, 42000)`,
      [userId]
    );

    for (const t of buildTransactions()) {
      const { rows: [row] } = await client.query(
        `INSERT INTO transactions (user_id, description, amount, status, post_date)
         VALUES ($1, $2, $3, 'posted', $4) RETURNING id`,
        [userId, t.description, t.amount, t.date]
      );
      await client.query(
        `INSERT INTO transaction_manual_accounts (transaction_id, user_id, cash_account_id)
         VALUES ($1, $2, $3)`,
        [row.id, userId, everyday.id]
      );
    }

    await client.query('COMMIT');
    console.log('[seed] Sample member Alex Morgan created.');
    return { created: true, userId };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const gate = allowed();
  if (!gate.ok) {
    console.log(`[seed] Skipped: ${gate.why}.`);
    process.exit(0);
  }
  const pool = require('../db/pool');
  seed(pool)
    .then(() => pool.end())
    .catch((e) => {
      console.error('[seed] Failed:', e.message);
      pool.end().finally(() => process.exit(1));
    });
}

module.exports = { allowed, buildTransactions, seed, EMAIL };
