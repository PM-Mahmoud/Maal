// db/assets.js — CRUD for the 7 granular asset/liability tables
// (cash_accounts, investments, properties, debts, super_accounts, incomes,
// other_assets — see migrations/1750800000000_asset_tables.js).
//
// Every read/write is scoped by user_id in the SQL itself — IDOR pattern
// matches db/advisor.js getMessages(): fetch by id AND user_id together,
// return null on no match rather than fetching then checking ownership.

const pool = require('./pool');
const { PROVIDER_SOURCES } = require('../lib/data-quality');

// Builds a `col1 = $2, col2 = $3, ...` SET clause + matching params for a
// partial update, skipping any key not present in `data`. Internal helper
// only — not part of the module's public shape.
function buildUpdateSet(columns, data, startIndex) {
  const setParts = [];
  const params = [];
  let i = startIndex;
  for (const col of columns) {
    if (Object.prototype.hasOwnProperty.call(data, col)) {
      setParts.push(`${col} = $${i}`);
      params.push(data[col]);
      i++;
    }
  }
  return { setParts, params };
}

// ─── cash_accounts ──────────────────────────────────────────────────────────

async function listCashAccounts(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM cash_accounts WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getCashAccount(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM cash_accounts WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createCashAccount(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO cash_accounts (user_id, label, institution, account_type, balance, currency, source, account_reference)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [userId, data.label || 'Bank account', data.institution || null, data.account_type || 'transaction',
     Math.round(Number(data.balance) || 0), data.currency || 'AUD', data.source || 'manual', data.account_reference || null]
  );
  return rows[0];
}

async function updateCashAccount(id, userId, data) {
  const { setParts, params } = buildUpdateSet(
    ['label', 'institution', 'account_type', 'balance', 'currency', 'source', 'account_reference'], data, 3
  );
  if (!setParts.length) return getCashAccount(id, userId);
  const { rows } = await pool.query(
    `UPDATE cash_accounts SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteCashAccount(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM cash_accounts WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── investments ────────────────────────────────────────────────────────────

async function listInvestments(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM investments WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getInvestment(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM investments WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createInvestment(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO investments (user_id, name, kind, ticker, units, value, cost_basis, currency, source, account_reference)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [userId, data.name || 'Investment', data.kind || 'other', data.ticker || null,
     Number(data.units) || 0, Math.round(Number(data.value) || 0), Math.round(Number(data.cost_basis) || 0), data.currency || 'AUD',
     data.source || 'manual', data.account_reference || null]
  );
  return rows[0];
}

async function updateInvestment(id, userId, data) {
  const { setParts, params } = buildUpdateSet(
    ['name', 'kind', 'ticker', 'units', 'value', 'cost_basis', 'currency'], data, 3
  );
  if (!setParts.length) return getInvestment(id, userId);
  const { rows } = await pool.query(
    `UPDATE investments SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteInvestment(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM investments WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── properties ─────────────────────────────────────────────────────────────

async function listProperties(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM properties WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getProperty(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM properties WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createProperty(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO properties (user_id, label, address, property_type, value, mortgage_balance, rental_income, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [userId, data.label || 'Property', data.address || null, data.property_type || 'residential',
     Math.round(Number(data.value) || 0), Math.round(Number(data.mortgage_balance) || 0), Math.round(Number(data.rental_income) || 0),
     data.source || 'manual']
  );
  return rows[0];
}

async function updateProperty(id, userId, data) {
  const { setParts, params } = buildUpdateSet(
    ['label', 'address', 'property_type', 'value', 'mortgage_balance', 'rental_income'], data, 3
  );
  if (!setParts.length) return getProperty(id, userId);
  const { rows } = await pool.query(
    `UPDATE properties SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteProperty(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM properties WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── debts ──────────────────────────────────────────────────────────────────

async function listDebts(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM debts WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getDebt(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM debts WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createDebt(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO debts (user_id, label, kind, balance, interest_rate, min_payment, source, account_reference)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [userId, data.label || 'Debt', data.kind || 'other',
     Math.round(Number(data.balance) || 0), Number(data.interest_rate) || 0, Math.round(Number(data.min_payment) || 0),
     data.source || 'manual', data.account_reference || null]
  );
  return rows[0];
}

async function updateDebt(id, userId, data) {
  const { setParts, params } = buildUpdateSet(
    ['label', 'kind', 'balance', 'interest_rate', 'min_payment'], data, 3
  );
  if (!setParts.length) return getDebt(id, userId);
  const { rows } = await pool.query(
    `UPDATE debts SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteDebt(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM debts WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── super_accounts ─────────────────────────────────────────────────────────

async function listSuperAccounts(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM super_accounts WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getSuperAccount(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM super_accounts WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createSuperAccount(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO super_accounts (user_id, label, fund_name, balance, employer_contrib, source, account_reference)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [userId, data.label || 'Super account', data.fund_name || null,
     Math.round(Number(data.balance) || 0), Math.round(Number(data.employer_contrib) || 0),
     data.source || 'manual', data.account_reference || null]
  );
  return rows[0];
}

async function updateSuperAccount(id, userId, data) {
  const { setParts, params } = buildUpdateSet(
    ['label', 'fund_name', 'balance', 'employer_contrib'], data, 3
  );
  if (!setParts.length) return getSuperAccount(id, userId);
  const { rows } = await pool.query(
    `UPDATE super_accounts SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteSuperAccount(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM super_accounts WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── incomes ────────────────────────────────────────────────────────────────

async function listIncomes(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM incomes WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getIncome(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM incomes WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createIncome(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO incomes (user_id, label, kind, annual_amount)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [userId, data.label || 'Primary income', data.kind || 'salary', Math.round(Number(data.annual_amount) || 0)]
  );
  return rows[0];
}

async function updateIncome(id, userId, data) {
  const { setParts, params } = buildUpdateSet(['label', 'kind', 'annual_amount'], data, 3);
  if (!setParts.length) return getIncome(id, userId);
  const { rows } = await pool.query(
    `UPDATE incomes SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteIncome(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM incomes WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── other_assets ───────────────────────────────────────────────────────────

async function listOtherAssets(userId) {
  const { rows } = await pool.query(
    `SELECT * FROM other_assets WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  );
  return rows;
}

async function getOtherAsset(id, userId) {
  const { rows } = await pool.query(
    `SELECT * FROM other_assets WHERE id = $1 AND user_id = $2`,
    [id, userId]
  );
  return rows[0] || null;
}

async function createOtherAsset(userId, data) {
  const { rows } = await pool.query(
    `INSERT INTO other_assets (user_id, label, kind, value)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [userId, data.label || 'Other asset', data.kind || 'other', Math.round(Number(data.value) || 0)]
  );
  return rows[0];
}

async function updateOtherAsset(id, userId, data) {
  const { setParts, params } = buildUpdateSet(['label', 'kind', 'value'], data, 3);
  if (!setParts.length) return getOtherAsset(id, userId);
  const { rows } = await pool.query(
    `UPDATE other_assets SET ${setParts.join(', ')}, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, ...params]
  );
  return rows[0] || null;
}

async function deleteOtherAsset(id, userId) {
  const { rows } = await pool.query(
    `DELETE FROM other_assets WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId]
  );
  return rows[0] || null;
}

// ─── Provider-account quality support ───────────────────────────────────────

// Projects every provider-owned financial account into the common shape
// consumed by the integrity checker. Values remain in their stored financial
// meaning; debt balances are positive liabilities, which is valid for this
// check.
async function listProviderAccountsForQuality(userId) {
  const { rows } = await pool.query(
    `SELECT 'cash:' || id AS id, account_reference, balance, source, updated_at
       FROM cash_accounts WHERE user_id = $1 AND source = ANY($2::text[])
     UNION ALL
     SELECT 'investment:' || id, account_reference, value AS balance, source, updated_at
       FROM investments WHERE user_id = $1 AND source = ANY($2::text[])
     UNION ALL
     SELECT 'debt:' || id, account_reference, balance, source, updated_at
       FROM debts WHERE user_id = $1 AND source = ANY($2::text[])
     UNION ALL
     SELECT 'super:' || id, account_reference, balance, source, updated_at
       FROM super_accounts WHERE user_id = $1 AND source = ANY($2::text[])`,
    [userId, [...PROVIDER_SOURCES]]
  );
  return rows;
}

// ─── Aggregate summary ──────────────────────────────────────────────────────

// Pure function: sums raw rows from all 7 tables into total figures. No I/O —
// this is what test/assets-summary.test.js exercises directly with fixture
// arrays, per CLAUDE.md's "financial calculations need a deterministic test"
// rule. Postgres BIGINT/NUMERIC columns arrive as strings — always Number()
// before summing (documented gotcha, bit this codebase once already).
// Internal metadata prevents an explicitly excluded account from reappearing
// through legacy profile fallbacks. A symbol leaves the API component keys intact.
const excludedTotals = Symbol('excluded totals');
// Debt types, rates and owners the HelloMaal Score needs (lib/score-inputs.js).
// Hidden, so it never reaches JSON or the parity checks on the totals.
const scoreDetail = Symbol('score detail');
const withScoreDetail = (summary, value) => Object.defineProperty(summary, scoreDetail, { value });

function summarizeAssets({ cashAccounts = [], investments = [], properties = [], debts = [], superAccounts = [], incomes = [], otherAssets = [] } = {}) {
  const excluded = new Set();
  const sum = (rows, column, totalField) => rows.reduce((total, row) => {
    if (totalField && row.include_in_net_worth === false) {
      excluded.add(totalField);
      return total;
    }
    return total + (Number(row[column]) || 0);
  }, 0);
  const summary = {
    cashTotal: sum(cashAccounts, 'balance', 'cashTotal'),
    investmentsTotal: sum(investments, 'value', 'investmentsTotal'),
    propertyTotal: sum(properties, 'value', 'propertyTotal'),
    propertyMortgageTotal: sum(properties, 'mortgage_balance', 'propertyMortgageTotal'),
    debtsTotal: sum(debts, 'balance', 'debtsTotal'),
    superTotal: sum(superAccounts, 'balance', 'superTotal'),
    incomeTotal: sum(incomes, 'annual_amount'),
    otherAssetsTotal: sum(otherAssets, 'value', 'otherAssetsTotal'),
  };
  if (excluded.size) summary[excludedTotals] = excluded;
  return summary;
}

// Canonical wealth equation used by the wealth overview API. Property mortgages
// live on property rows rather than in debts, so both liability components are
// subtracted exactly once.
function wealthTotalsFromSummary(summary = {}) {
  // Amounts typed in Financial health that no account holds (HECS-HELP is typedHecsTotal).
  const typed = (key) => Number(summary.typed?.[key]) || 0;
  const assetTotal = ['cashTotal', 'investmentsTotal', 'propertyTotal', 'superTotal', 'otherAssetsTotal', 'equityTotal']
    .reduce((total, field) => total + (Number(summary[field]) || 0), 0)
    + typed('cash') + typed('investments') + typed('super') + typed('home');
  const liabilityTotal = (Number(summary.propertyMortgageTotal) || 0) + (Number(summary.debtsTotal) || 0) + (Number(summary.typedHecsTotal) || 0) + typed('homeLoan') + typed('debt');
  return { assetTotal, liabilityTotal, netWorth: assetTotal - liabilityTotal };
}

// Merges a flat user_profiles row with an asset summary into the shape
// computeMaalScore() (and other flat-column consumers) expect — WITHOUT
// dropping any existing user's data on the floor. Per-field fallback: a
// field only switches to the granular-table total once that table actually
// has rows for this user; until backfill runs (or the user starts using the
// new asset UI), each field keeps reading its flat column. This is what
// makes it safe to deploy the Phase 3 aggregation swap before Phase 4's
// backfill has actually run against production — without this, every
// existing user's score would crater to near-zero the moment this ships,
// since the new tables start out empty for everyone.
function mergeAssetSummaryIntoProfile(profile, assetSummary) {
  const p = profile || {};
  const s = assetSummary || {};
  const detail = s[scoreDetail];
  // A recorded account answers even at $0, so an older figure can't come back.
  const totalOrProfile = (field, profileField, recorded) =>
    s[excludedTotals]?.has(field) || recorded || s[field] > 0 ? s[field] : (Number(p[profileField]) || 0);
  return {
    ...p,
    cash_savings: totalOrProfile('cashTotal', 'cash_savings', detail?.cashRecorded),
    super_balance: totalOrProfile('superTotal', 'super_balance', detail?.superRecorded),
    investment_portfolio: totalOrProfile('investmentsTotal', 'investment_portfolio', detail?.investmentsRecorded),
    property_value: totalOrProfile('propertyTotal', 'property_value', detail?.anyProperty),
    total_debt: totalOrProfile('debtsTotal', 'total_debt', detail?.debtsRecorded),
    property_mortgage_balance: s.propertyMortgageTotal ?? 0,
    // Visible vested equity (HEL-156) is an asset like other_assets for net worth.
    other_assets_total: (s.otherAssetsTotal ?? 0) + (Number(s.equityTotal) || 0),
    // Income was computed by summarizeAssets but never merged, so a user whose
    // income lives only in the `incomes` table scored as if they earned $0 —
    // which floors the savings, debt and trajectory pillars at once.
    annual_income: s.incomeTotal > 0 ? s.incomeTotal : (Number(p.annual_income) || 0),
    // What the member owes in HECS-HELP (tax and the advisor read it): the
    // account when there is one, else the typed figure. An account is already in
    // total_debt, so net worth uses typed_hecs.
    ...(detail?.hecsRecorded ? { hecs_balance: detail.ownHecs } : {}),
    typed_hecs: detail?.hecsRecorded ? 0 : (Number(p.hecs_balance) || 0),
    ...(detail ? { score_detail: detail } : {}),
  };
}

// The user_profiles columns that hold amounts a member can type.
const TYPED_COLUMNS = 'cash_savings, super_balance, investment_portfolio, property_value, total_debt, hecs_balance, onboarding_data';

/** Net worth amounts typed in Financial health that no account holds (lib/score-inputs.js). */
function typedAmounts(profile, summary) {
  return require('../lib/score-inputs').profileFacts(mergeAssetSummaryIntoProfile(profile, summary)).typed;
}

/** Totals for rows already read, with the detail the score needs. */
function summarizeWithDetail(accounts) {
  return withScoreDetail(summarizeAssets(accounts), require('../lib/score-inputs').accountDetail(accounts));
}

// Fetches all 7 tables for a user and summarizes them in one call. Thin
// wrapper around summarizeAssets() — keep new calculation logic in the pure
// function above, not here, so it stays testable without a DB.
async function getLegacyAssetSummary(userId) {
  const tables = [
    ['cashAccounts', 'cash_accounts'],
    ['investments', 'investments'],
    ['properties', 'properties'],
    ['debts', 'debts'],
    ['superAccounts', 'super_accounts'],
    ['incomes', 'incomes'],
    ['otherAssets', 'other_assets'],
  ];
  const { rows } = await pool.query(
    tables.map(([key, table]) =>
      `SELECT '${key}' AS key, coalesce(json_agg(t ORDER BY t.created_at DESC), '[]') AS accounts
         FROM ${table} t WHERE t.user_id = $1`
    ).join(' UNION ALL '),
    [userId]
  );
  const accounts = Object.fromEntries(rows.map((row) => [row.key, row.accounts]));
  return summarizeWithDetail(accounts);
}

function canonicalSummaryMatchesLegacy(canonical, legacy) {
  const fields = ['cashTotal', 'investmentsTotal', 'propertyTotal', 'propertyMortgageTotal', 'debtsTotal', 'superTotal', 'otherAssetsTotal'];
  return fields.every((field) => Math.abs((Number(canonical[field]) || 0) - (Number(legacy[field]) || 0)) <= 0.01);
}

// Parity-gated dual read for the compatibility rollout. Canonical valuations
// become authoritative only when every component matches the legacy register;
// partial/stale backfills fail safely to the legacy summary.
// Equity grants the user shows in net worth (HEL-156) sit outside both the
// legacy register and the canonical snapshot, so they join the summary as
// their own `equityTotal` component after the parity check.
function withVisibleEquity(summary, equityTotal) {
  summary.equityTotal = Math.round((Number(equityTotal) || 0) * 100) / 100;
  return summary;
}

async function getAssetSummary(userId) {
  const equity = require('./equity').visibleEquityTotal(userId);
  const typed = pool.query(`SELECT ${TYPED_COLUMNS} FROM user_profiles WHERE user_id = $1`, [userId]);
  // Awaited below; avoids an unhandled rejection meanwhile.
  equity.catch(() => {});
  typed.catch(() => {});
  const summary = withVisibleEquity(await getRegisterAssetSummary(userId), await equity);
  // Amounts typed in Financial health, where no account holds them.
  const { rows } = await typed;
  summary.typed = typedAmounts(rows[0], summary);
  summary.typedHecsTotal = summary.typed.hecs;
  return summary;
}

async function getRegisterAssetSummary(userId) {
  // Start the canonical read alongside the legacy one (each DB round-trip is
  // costly); its failure is captured here and handled in the catch below.
  const canonical = require('./canonical-wealth').getCanonicalSnapshot(userId)
    .then((snapshot) => ({ snapshot }), (error) => ({ error }));
  const legacy = await getLegacyAssetSummary(userId);
  try {
    const { snapshot, error } = await canonical;
    if (error) throw error;
    // The canonical holdings inventory keeps all assets. Its totals do not
    // carry the legacy register's user-selected display exclusions.
    if (legacy[excludedTotals] || !snapshot.valuations.length || !canonicalSummaryMatchesLegacy(snapshot.summary, legacy)) return legacy;
    return withScoreDetail({
      cashTotal: snapshot.summary.cashTotal,
      investmentsTotal: snapshot.summary.investmentsTotal,
      propertyTotal: snapshot.summary.propertyTotal,
      propertyMortgageTotal: snapshot.summary.propertyMortgageTotal,
      debtsTotal: snapshot.summary.debtsTotal,
      superTotal: snapshot.summary.superTotal,
      incomeTotal: legacy.incomeTotal,
      otherAssetsTotal: snapshot.summary.otherAssetsTotal,
    }, legacy[scoreDetail]);
  } catch (error) {
    // Deployment-order safety for processes started before the migration has
    // created the canonical tables. Other database failures remain visible.
    if (error && error.code === '42P01') return legacy;
    throw error;
  }
}

module.exports = {
  listCashAccounts, getCashAccount, createCashAccount, updateCashAccount, deleteCashAccount,
  listInvestments, getInvestment, createInvestment, updateInvestment, deleteInvestment,
  listProperties, getProperty, createProperty, updateProperty, deleteProperty,
  listDebts, getDebt, createDebt, updateDebt, deleteDebt,
  listSuperAccounts, getSuperAccount, createSuperAccount, updateSuperAccount, deleteSuperAccount,
  listIncomes, getIncome, createIncome, updateIncome, deleteIncome,
  listOtherAssets, getOtherAsset, createOtherAsset, updateOtherAsset, deleteOtherAsset,
  listProviderAccountsForQuality,
  summarizeAssets, summarizeWithDetail, typedAmounts, TYPED_COLUMNS, wealthTotalsFromSummary, canonicalSummaryMatchesLegacy,
  getLegacyAssetSummary, getAssetSummary, mergeAssetSummaryIntoProfile, withVisibleEquity,
};
