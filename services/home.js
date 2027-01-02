'use strict';
// services/home.js — GET /v1/home: everything the Home page draws, in one
// request (HEL-171).
//
// Home used to ask 18 endpoints, and each one read the session, the profile and
// the accounts again. Here the sections share those reads (lib/shared-reads.js).
// Each section is the same data its own endpoint returns; those endpoints stay
// for the other pages and the iPhone app.
//
// A section that can't be read is null and named in `errors`, so Home says it
// couldn't load instead of showing $0, and the other sections still show.

const { safeError } = require('../lib/safe-log');
const { withSharedReads } = require('../lib/shared-reads');

const HISTORY_DAYS = 3660;
const FORECAST_DAYS = 30;

const ACCOUNT_KEYS = {
  cash: 'cashAccounts', investments: 'investments', super: 'superAccounts',
  properties: 'properties', debts: 'debts', other: 'otherAssets',
};
const isoTime = (value) => (value ? new Date(value).toISOString() : value);

/** Account rows by kind, oldest first, with ids and times as /v1/:table sends them. */
async function accounts(userId) {
  const rows = await require('../db/assets').listAccountRows(userId);
  return Object.fromEntries(Object.entries(ACCOUNT_KEYS).map(([kind, key]) => [kind, (rows[key] || [])
    .map((row) => ({ ...row, id: String(row.id), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at) }))
    .sort((a, b) => Number(a.id) - Number(b.id))]));
}

async function profile(userId) {
  const { getProfileByUserId, normalizeProfile } = require('../db/profiles');
  const [row, user] = await Promise.all([getProfileByUserId(userId), require('../db/users').findUserById(userId)]);
  return normalizeProfile(row, user);
}

async function budgets(userId) {
  const { toBudget, totalMonthlyBudget } = require('../lib/spending-settings');
  const list = (await require('../db/budgets').listBudgets(userId)).map(toBudget);
  return { budgets: list, total: totalMonthlyBudget(list) };
}

/** The 30-day balance forecast and the cash risks found in it. */
async function cash(userId) {
  const forecast = await require('./cashflow-forecast').cashflowForecast(userId, { days: FORECAST_DAYS });
  const { detectCashRisks } = require('../lib/cash-risks');
  return { forecast, risks: detectCashRisks(forecast, { days: FORECAST_DAYS, threshold: 0 }) };
}

const SECTIONS = {
  profile,
  accounts,
  equity: async (userId) => require('../lib/equity')
    .visibleEquity(await require('../db/equity').listCompaniesWithGrants(userId), new Date()).accounts,
  typed: async (userId) => (await require('../db/assets').getAssetSummary(userId)).typed,
  snapshots: (userId) => require('./member-reads').snapshots(userId, HISTORY_DAYS),
  performance: (userId) => require('./investment-performance').investmentPerformance(userId, HISTORY_DAYS),
  cash,
  transactions: (userId, { from }) => require('./member-reads').transactions(userId, { from }),
  score: (userId) => require('./member-reads').score(userId),
  estimates: (userId) => require('./home-insights').homeInsights(userId),
  budgets,
  settings: async (userId) => require('../lib/spending-settings')
    .normaliseSettings(await require('../db/budgets').getSettings(userId)),
  goals: (userId) => require('../db/goals').listGoals(userId),
  recurring: async (userId) => (await require('./member-reads').recurring(userId)).recurring,
  family: (userId) => require('../db/collaboration').homeFamily(userId),
};

/** Every section for one member. `from` is the first day of transactions to send. */
async function loadHome(userId, options = {}, sections = SECTIONS) {
  const errors = [];
  const loaded = await withSharedReads(() => Promise.all(Object.entries(sections).map(async ([name, load]) => {
    try {
      return [name, await load(userId, options)];
    } catch (error) {
      console.error(`/api/v1/home ${name} error:`, safeError(error));
      errors.push(name);
      return [name, null];
    }
  })));
  return { ...Object.fromEntries(loaded), errors };
}

// What Home draws from an account row (shared/home-accounts.mjs buildHomeAccounts
// and the holdings table). Fields that are empty are left out.
const ACCOUNT_FIELDS = ['id', 'label', 'name', 'institution', 'platform', 'fund_name', 'provider', 'lender', 'ticker', 'kind', 'account_type',
  'property_type', 'source', 'balance', 'value', 'cost_basis', 'units', 'mortgage_balance', 'currency', 'owner', 'account_reference',
  'account_ending', 'include_in_net_worth', 'created_at', 'updated_at'];
const filled = (row, fields) => Object.fromEntries(fields.filter((name) => row[name] !== null && row[name] !== undefined && row[name] !== '')
  .map((name) => [name, row[name]]));
const GOAL_FIELDS = ['id', 'name', 'category', 'type', 'source_type', 'target_kind', 'target_pct', 'target_amount', 'current_amount', 'baseline_amount', 'target_date', 'monthly_amount',
  'created_at', 'archived_at', 'reached', 'source_missing'];
const GOALS_SHOWN = 3;
// Enough for five weekly points; the first ever is kept for members without recent ones.
const SCORE_DAYS = 40;

/** The member's date as a Date in this server's zone: the spending maths reads its local parts. */
const localDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const monthsBefore = (today, count) => require('../lib/invest-holdings').isoDate(new Date(today.getFullYear(), today.getMonth() - count, 1));

const PAGE_SECTIONS = {
  name: async (userId) => (await profile(userId)).display_name,
  accounts: async (userId) => Object.fromEntries(Object.entries(await accounts(userId))
    .map(([kind, rows]) => [kind, rows.map((row) => filled(row, ACCOUNT_FIELDS))])),
  equity: SECTIONS.equity,
  typed: SECTIONS.typed,
  history: async (userId) => {
    const { packHistory } = await import('../shared/net-worth-history.mjs');
    return packHistory((await require('../db/snapshots').getSnapshots(userId, HISTORY_DAYS)).map((row) => ({
      date: row.snap_date, netWorth: row.net_worth, assets: row.assets_total, investments: row.invest_balance, debts: row.debts_total })));
  },
  totals: (userId, { today }) => require('../db/spending-totals').spendingTotals(userId, { from: monthsBefore(today, 5), daily: monthsBefore(today, 3) }),
  score: async (userId) => {
    const { ok, rules, history, ...score } = await SECTIONS.score(userId);
    return { ...score, history: history.length > SCORE_DAYS ? [history[0], ...history.slice(-SCORE_DAYS)] : history };
  },
  estimates: SECTIONS.estimates,
  budgets,
  settings: SECTIONS.settings,
  goals: async (userId) => {
    const goals = await SECTIONS.goals(userId);
    return { count: goals.length, newest: goals.slice(0, GOALS_SHOWN).map((goal) => filled(goal, GOAL_FIELDS)) };
  },
  recurring: SECTIONS.recurring,
  family: SECTIONS.family,
};

/**
 * GET /v1/home/page?today=YYYY-MM-DD: the figures Home draws, worked out here
 * from totals the database adds up. `today` is the member's own date. Home on
 * the website uses this; /v1/home keeps its rows for the iPhone app.
 */
async function loadHomePage(userId, { today }, sections = PAGE_SECTIONS) {
  const { homeSpending } = await import('../shared/home-spending.mjs');
  const { homeBudgetFrom } = await import('../shared/home-budget.mjs');
  const { totalRows } = await import('../shared/spending-totals.mjs');
  const { totals, budgets: set, settings, recurring, errors, ...rest } = await loadHome(userId, { today }, sections);
  const transactions = totals && totalRows(totals);
  const { budget, failed } = homeBudgetFrom({ budgets: set, settings, transactions, recurring, today });
  return {
    ...rest,
    spending: totals && { any: totals.any, ...homeSpending(transactions, today, settings?.excluded_groups) },
    budget,
    errors: [...errors, ...(failed ? ['budget'] : [])],
  };
}

async function homePageHandler(req, res) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  if (!require('../lib/data-quality').parsePostingDate(req.query.today)) return res.status(400).json({ error: 'Choose a valid date.' });
  return res.json(await loadHomePage(req.session.userId, { today: localDay(req.query.today) }));
}

async function homeHandler(req, res) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { from } = req.query;
  if (from !== undefined && !require('../lib/data-quality').parsePostingDate(from)) {
    return res.status(400).json({ error: 'Choose a valid start date.' });
  }
  return res.json(await loadHome(req.session.userId, { from }));
}

module.exports = { loadHome, homeHandler, loadHomePage, homePageHandler };
