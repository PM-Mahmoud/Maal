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

// Deterministic daily balances for the past year, ending at the canonical
// sample figures. Gentle growth with a small wobble; debts stay flat.
function buildSnapshots(today = new Date()) {
  const day = 24 * 60 * 60 * 1000;
  const end = { super: 79228, investments: 80082, cash: 43210, debts: 18200 };
  const out = [];
  for (let d = 365; d >= 0; d--) {
    const t = 1 - d / 365;
    const wobble = Math.sin(d / 9) * 0.012 + Math.sin(d / 31) * 0.018;
    const sup = Math.round(end.super * (0.86 + 0.14 * t));
    const inv = Math.round(end.investments * (0.8 + 0.2 * t + (d ? wobble : 0)));
    const cash = Math.round(end.cash * (0.82 + 0.18 * t + (d ? wobble / 3 : 0)));
    const assets = sup + inv + cash;
    out.push({
      date: new Date(today.getTime() - d * day).toISOString().slice(0, 10),
      super: sup, investments: inv, cash, debts: end.debts, assets, netWorth: assets - end.debts,
    });
  }
  return out;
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

    // Canonical sample set (Figma, homepage-cards-design): assets $202,520 =
    // super $79,228 + investments $80,082 + cash $43,210; HECS-HELP $18,200;
    // net worth $184,320.
    await client.query(
      `INSERT INTO user_profiles (user_id, profession, annual_income, super_balance, hecs_balance,
         cash_savings, monthly_expenses, retirement_age, completed_onboarding, onboarding_data)
       VALUES ($1, 'Physiotherapist', 118000, 79228, 18200, 43210, 5200, 65, true, $2)`,
      [userId, JSON.stringify({
        first_name: 'Alex', partner_name: 'Sam Morgan', suburb: 'Surry Hills', state: 'NSW', sample: true,
        // Settings → Profile / Financial profile sample (Figma page 20).
        legal_name: 'Alex Morgan', date_of_birth: '1994-03-14', profile_colour: 'jade', mobile: '+61 412 345 678',
        address: { line1: '12 Crown Street', suburb: 'Surry Hills', state: 'NSW', postcode: '2010' },
        partner: { name: 'Sam Morgan', date_of_birth: '1995-08-02', colour: 'ochre' },
        dependants: 2, employment_status: 'full_time', tax_residency: 'resident',
        financial_profile: {
          has_dependants: true, dependant_ages: [4, 7], partner_employment_status: 'part_time', partner_annual_income: 52000,
          completed: { dependants: new Date().toISOString() },
        },
      })]
    );

    await client.query(
      `INSERT INTO user_trials (user_id, started_at, ends_at)
       VALUES ($1, NOW(), NOW() + INTERVAL '14 days') ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const { rows: [everyday] } = await client.query(
      `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source, owner)
       VALUES ($1, 'Everyday account', 'Commonwealth Bank', 'transaction', 4210, 'AUD', 'manual', 'me') RETURNING id`,
      [userId]
    );
    await client.query(
      `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source, owner, account_detail)
       VALUES ($1, 'Saver', 'Commonwealth Bank', 'savings', 18400, 'AUD', 'manual', 'me', 'bonus_saver'),
              ($1, 'Savings account', 'ING', 'savings', 20600, 'AUD', 'manual', 'me', 'online_saver')`,
      [userId]
    );
    await client.query(
      `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source, include_in_net_worth, owner)
       VALUES ($1, 'Joint travel account', 'ING', 'savings', 1250, 'AUD', 'manual', false, 'shared')`,
      [userId]
    );
    await client.query(
      `INSERT INTO super_accounts (user_id, label, fund_name, balance, employer_contrib, source)
       VALUES ($1, 'Super fund', 'Super fund', 79228, 13570, 'manual')`,
      [userId]
    );
    // Investments (Figma page 23 sample, $80,082): manual holdings with their
    // side-table detail so Holdings › Edit holdings works locally.
    const holdings = [
      ['Vanguard MSCI Index International Shares ETF', 'etf', 'VGS.AX', 140, 112.4, 138.92, 'CommSec', '2023-08-14'],
      ['Vanguard Australian Shares Index ETF', 'etf', 'VAS.AX', 182, 98.12, 104.55, 'CommSec', '2023-08-14'],
      ['Bitcoin', 'crypto', 'BTC', 0.0815, 61250, 139820, 'Crypto wallet', '2024-11-21'],
      ['Betashares Nasdaq 100 ETF', 'etf', 'NDQ.AX', 210, 38.9, 51.06, 'NAB Trade', '2024-05-07'],
      ['Ethereum', 'crypto', 'ETH', 1.6, 3910, 5228, 'Crypto wallet', '2025-02-10'],
      ['Commonwealth Bank of Australia', 'stock', 'CBA.AX', 40, 101.2, 158.31, 'CommSec', '2022-03-02'],
      ['BHP Group', 'stock', 'BHP.AX', 120, 44.8, 39.92, 'NAB Trade', '2024-01-18'],
    ];
    for (const [name, kind, symbol, units, unitCost, price, account, date] of holdings) {
      const { rows: inv } = await client.query(
        `INSERT INTO investments (user_id, name, kind, ticker, units, value, cost_basis, currency, source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'AUD', 'manual') RETURNING id`,
        [userId, name, kind, symbol, units, Math.round(units * price), Math.round(units * unitCost)]
      );
      await client.query(
        `INSERT INTO invest_manual_holdings
           (investment_id, user_id, symbol, exchange, account_name, unit_cost, purchase_date, last_price, last_price_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
        [inv[0].id, userId, symbol, symbol.endsWith('.AX') ? 'ASX' : 'Crypto', account, unitCost, date, price]
      );
    }
    await client.query(
      `INSERT INTO debts (user_id, label, kind, balance, interest_rate, min_payment, source)
       VALUES ($1, 'HECS-HELP', 'hecs', 18200, 0, 0, 'manual')`,
      [userId]
    );
    await client.query(
      `INSERT INTO goals (user_id, name, category, description, source_type, target_kind,
         target_amount, current_amount, target_date, type, target, current, created_at)
       VALUES ($1, 'Emergency fund', 'emergency', 'Three months of expenses', 'manual', 'amount', 25200, 18900, CURRENT_DATE + 120, 'Save', 25200, 18900, NOW() - INTERVAL '300 days'),
              ($1, 'Home deposit', 'home', 'Deposit for a first home', 'manual', 'amount', 120000, 34500, CURRENT_DATE + 400, 'Save', 120000, 34500, NOW() - INTERVAL '400 days'),
              ($1, 'Japan trip', 'travel', 'Two weeks in spring', 'manual', 'amount', 6000, 2400, CURRENT_DATE + 200, 'Save', 6000, 2400, NOW() - INTERVAL '100 days')`,
      [userId]
    );
    await client.query(
      `INSERT INTO budgets (user_id, category_group, monthly_amount)
       VALUES ($1, NULL, 3500), ($1, 'Housing', 2800), ($1, 'Food & Dining', 600), ($1, 'Auto & Transport', 300)`,
      [userId]
    );

    // A year of daily net worth history ending at today's figures, so the
    // charts have a shape to show (sample data only).
    for (const s of buildSnapshots()) {
      await client.query(
        `INSERT INTO net_worth_snapshots (user_id, snap_date, net_worth, assets_total, super_balance,
           invest_balance, debts_total, cash_balance)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (user_id, snap_date) DO NOTHING`,
        [userId, s.date, s.netWorth, s.assets, s.super, s.investments, s.debts, s.cash]
      );
    }
    // Accounts page (Figma 152:888): 120 days of Everyday account balances
    // ending at today's $4,210 (pay day lifts, rent and spending drain it).
    for (let d = 120; d >= 1; d--) {
      const cycle = d % 14;
      const value = Math.round(4210 + 1900 * Math.sin(d / 9) + (cycle < 3 ? 1200 : 0) + d * 6);
      await client.query(
        `INSERT INTO account_net_worth_snapshots (user_id, snap_date, account_key, net_worth)
         VALUES ($1, CURRENT_DATE - $2::int, $3, $4) ON CONFLICT (user_id, account_key, snap_date) DO NOTHING`,
        [userId, d, `cash:${everyday.id}`, value]
      );
    }
    for (const [weeksAgo, score] of [[4, 64], [3, 66], [2, 68], [1, 69]]) {
      await client.query(
        `INSERT INTO maal_score_snapshots (user_id, snap_date, score, band)
         VALUES ($1, CURRENT_DATE - $2::int, $3, 'Strong') ON CONFLICT (user_id, snap_date) DO NOTHING`,
        [userId, weeksAgo * 7, score]
      );
    }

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

module.exports = { allowed, buildTransactions, buildSnapshots, seed, EMAIL };
