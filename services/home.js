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
async function loadHome(userId, { from } = {}, sections = SECTIONS) {
  const errors = [];
  const loaded = await withSharedReads(() => Promise.all(Object.entries(sections).map(async ([name, load]) => {
    try {
      return [name, await load(userId, { from })];
    } catch (error) {
      console.error(`/api/v1/home ${name} error:`, safeError(error));
      errors.push(name);
      return [name, null];
    }
  })));
  return { ...Object.fromEntries(loaded), errors };
}

async function homeHandler(req, res) {
  if (!req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
  const { from } = req.query;
  if (from !== undefined && !require('../lib/data-quality').parsePostingDate(from)) {
    return res.status(400).json({ error: 'Choose a valid start date.' });
  }
  return res.json(await loadHome(req.session.userId, { from }));
}

module.exports = { loadHome, homeHandler };
