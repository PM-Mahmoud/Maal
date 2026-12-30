// db/goals.js — goals with live progress (Goals page, Figma page 25).
//
// A goal stores its target and (for linked goals) a `source_type` pointing at
// one part of the user's live position: an aggregate (net worth, cash, super,
// investments, debts), ONE account (`source_ref` "cash:<id>" / "debt:<id>") or
// ONE spending category (`source_ref` = its name). Progress is DERIVED at read
// time by lib/goal-progress (pure, tested), never stored as a stale number.
// Columns: migrations 1752700000000_goals_live_source + 1765800000000_goals_plan.
// Every query filters by user_id in the SQL itself.

const { pool } = require('./auth');
const assetsDb = require('./assets');
const { getProfileByUserId } = require('./profiles');
const { snapshotValuesFromProfile } = require('./snapshots');
const { withSharedReads } = require('../lib/shared-reads');
const { deriveGoalProgress, defaultSourceForCategory, isSourceMissing } = require('../lib/goal-progress');

const SOURCE_TYPES = new Set(['manual', 'net_worth', 'cash', 'super', 'investments', 'debts', 'account', 'category']);
const TARGET_KINDS = new Set(['amount', 'percent']);
const OWNERS = new Set(['me', 'partner', 'shared']);
const ACCOUNT_REF = /^(cash|debt):\d{1,18}$/;

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function money(v) { return Math.round(Math.max(0, num(v)) * 100) / 100; }

// Net total moved into each named spending category: money out counts up,
// money back counts down (transactions are signed, spending negative). A split
// transaction counts by its parts (always stored positive), each in its own
// category, and the category on the transaction itself no longer applies.
async function categoryTotals(userId, names) {
  const list = [...new Set((names || []).filter(Boolean).map(String))];
  if (!list.length) return {};
  const r = await pool.query(
    `SELECT p.name, COALESCE(SUM(-p.amount), 0) AS total
       FROM transactions t
       LEFT JOIN transaction_categories c ON c.transaction_id = t.id AND c.user_id = $1
       LEFT JOIN transaction_splits s ON s.transaction_id = t.id AND s.user_id = $1
      CROSS JOIN LATERAL (
        SELECT CASE WHEN s.id IS NULL THEN c.category_group ELSE s.category_group END AS name,
               CASE WHEN s.id IS NULL THEN t.amount ELSE SIGN(t.amount) * s.amount END AS amount
      ) p
      WHERE t.user_id = $1 AND p.name = ANY($2::text[])
      GROUP BY p.name`,
    [userId, list]
  );
  const out = {};
  for (const row of r.rows) out[row.name] = num(row.total);
  return out;
}

// The user's bank accounts and debts, for "One account" (live balances).
async function listGoalAccounts(userId) {
  const [cash, debts] = await Promise.all([
    pool.query(
      `SELECT id, label, institution, account_type, balance, owner
         FROM cash_accounts WHERE user_id = $1 ORDER BY balance DESC NULLS LAST, id`,
      [userId]
    ),
    pool.query(
      `SELECT id, label, kind, institution, balance, owner
         FROM debts WHERE user_id = $1 ORDER BY balance DESC NULLS LAST, id`,
      [userId]
    ),
  ]);
  return [
    ...cash.rows.map((r) => ({
      key: `cash:${r.id}`, kind: 'cash', name: r.label || 'Bank account', institution: r.institution || null,
      type: r.account_type || null, balance: num(r.balance), owner: r.owner || null,
    })),
    ...debts.rows.map((r) => ({
      key: `debt:${r.id}`, kind: 'debt', name: r.label || 'Debt', institution: r.institution || null,
      type: r.kind || null, balance: num(r.balance), owner: r.owner || null,
    })),
  ];
}

// The same accounts from the rows the asset summary reads, for their balances only.
async function accountBalances(userId) {
  const { cashAccounts = [], debts = [] } = await assetsDb.listAccountRows(userId);
  return [
    ...cashAccounts.map((r) => ({ key: `cash:${r.id}`, balance: num(r.balance) })),
    ...debts.map((r) => ({ key: `debt:${r.id}`, balance: num(r.balance) })),
  ];
}

// Live { netWorth, cash, super, investments, debts, accounts, categories } for
// a user. Totals are computed exactly like the dashboard/snapshots so a goal
// and the net-worth tiles agree.
async function getLiveFinancials(userId, { categories = [], accounts = null } = {}) {
  const [profile, assetSummary, accountRows, categoryValues] = await withSharedReads(() => Promise.all([
    getProfileByUserId(userId),
    assetsDb.getAssetSummary(userId),
    accounts || accountBalances(userId),
    categoryTotals(userId, categories).catch(() => ({})),
  ]));
  const effective = assetsDb.mergeAssetSummaryIntoProfile(profile || {}, assetSummary);
  const v = snapshotValuesFromProfile(effective);
  const byKey = Object.fromEntries(accountRows.map((a) => [a.key, a.balance]));
  return {
    netWorth: v.netWorth,
    cash: v.cashBalance,
    super: v.superBalance,
    investments: v.investBalance,
    debts: v.debtsTotal,
    accounts: byKey,
    categories: categoryValues,
  };
}

function sourceBaseline(sourceType, sourceRef, fin) {
  const f = fin || {};
  switch (sourceType) {
    case 'manual': return 0;
    case 'account': return num((f.accounts || {})[sourceRef]);
    case 'category': return num((f.categories || {})[sourceRef]);
    case 'net_worth': return num(f.netWorth);
    default: return num(f[sourceType]);
  }
}

function bool(v, fallback) {
  if (v === true || v === false) return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return fallback;
}

// Normalise a create/update payload into stored columns. `financials` is used
// to snapshot the baseline for a linked goal so pay-off progress and percent
// targets have a fixed reference point.
function normalize(body, financials, { isCreate, existing } = {}) {
  const b = body || {};
  const e = existing || {};
  const category = b.category != null ? String(b.category).slice(0, 40) : e.category || null;

  let sourceType = b.source_type != null ? String(b.source_type) : e.source_type;
  if (sourceType == null && isCreate) sourceType = defaultSourceForCategory(category);
  if (!SOURCE_TYPES.has(sourceType)) sourceType = 'manual';

  let sourceRef = b.source_ref !== undefined ? (b.source_ref == null ? null : String(b.source_ref).trim().slice(0, 40)) : e.source_ref || null;
  if (sourceType === 'account' && !ACCOUNT_REF.test(sourceRef || '')) { sourceType = 'manual'; sourceRef = null; }
  if (sourceType === 'category' && !sourceRef) sourceType = 'manual';
  if (sourceType !== 'account' && sourceType !== 'category') sourceRef = null;

  let targetKind = b.target_kind != null ? String(b.target_kind) : e.target_kind || 'amount';
  if (!TARGET_KINDS.has(targetKind)) targetKind = 'amount';

  const owner = OWNERS.has(String(b.owner)) ? String(b.owner) : (OWNERS.has(e.owner) ? e.owner : 'me');
  let monthly = e.monthly_amount != null ? money(e.monthly_amount) : null;
  if (b.monthly_amount !== undefined) monthly = b.monthly_amount === null || b.monthly_amount === '' ? null : money(b.monthly_amount);

  const archived = bool(b.archived, undefined);
  const reached = bool(b.reached, undefined);
  const now = new Date();

  const out = {
    source_type: sourceType,
    source_ref: sourceRef,
    target_kind: targetKind,
    target_pct: b.target_pct != null ? Math.max(0, num(b.target_pct)) : (existing ? e.target_pct : null),
    target_amount: b.target_amount != null ? money(b.target_amount) : (existing ? num(e.target_amount) : 0),
    target_date: b.target_date !== undefined ? (b.target_date || null) : (existing ? e.target_date : null),
    description: b.description !== undefined ? (b.description ? String(b.description).slice(0, 500) : null) : (existing ? e.description : null),
    name: b.name != null ? String(b.name).trim().slice(0, 200) || 'Goal' : e.name || 'Goal',
    category,
    owner,
    monthly_amount: monthly,
    show_in_forecast: bool(b.show_in_forecast, existing ? Boolean(e.show_in_forecast) : false),
    archived_at: archived === true ? (e.archived_at || now) : archived === false ? null : (e.archived_at || null),
    reached_at: reached === true ? (e.reached_at || now) : reached === false ? null : (e.reached_at || null),
  };

  // baseline: the source value at creation. Only (re)captured on create or when
  // the source changes, so ongoing progress stays anchored.
  const sourceChanged = existing && (e.source_type !== sourceType || (e.source_ref || null) !== sourceRef);
  if (isCreate || sourceChanged) out.baseline_amount = sourceBaseline(sourceType, sourceRef, financials);
  else out.baseline_amount = existing ? num(e.baseline_amount) : 0;

  // current_amount is only a stored value for MANUAL goals; linked goals derive
  // it, so we ignore any client-sent current_amount for them.
  out.current_amount = sourceType === 'manual'
    ? money(b.current_amount != null ? b.current_amount : (existing ? e.current_amount : 0))
    : 0;

  return out;
}

// Attach derived progress to a stored goal row.
function withProgress(row, financials) {
  const derived = deriveGoalProgress(row, financials);
  const autoTracked = Boolean(row.source_type && row.source_type !== 'manual');
  return {
    ...row,
    target_amount: derived.target_amount,
    current_amount: derived.current_amount,
    baseline_amount: num(row.baseline_amount),
    monthly_amount: row.monthly_amount == null ? null : num(row.monthly_amount),
    show_in_forecast: Boolean(row.show_in_forecast),
    owner: row.owner || 'me',
    progress_pct: derived.pct,
    reached: derived.reached || Boolean(row.reached_at),
    archived: Boolean(row.archived_at),
    auto_tracked: autoTracked,
    // The account this goal follows has been removed.
    source_missing: isSourceMissing(row, financials),
    // Legacy aliases for older readers (target/current/type).
    target: derived.target_amount,
    current: derived.current_amount,
    type: row.category || 'Save',
  };
}

const COLUMNS = `id, name, category, description, source_type, source_ref, target_kind, target_pct,
  target_amount, current_amount, baseline_amount, target_date, owner, monthly_amount,
  show_in_forecast, archived_at, reached_at, created_at, updated_at`;

// Active goals by default; { includeArchived: true } for the Goals page.
async function listGoals(userId, { includeArchived = false } = {}) {
  const r = await pool.query(
    `SELECT ${COLUMNS} FROM goals
      WHERE user_id = $1 ${includeArchived ? '' : 'AND archived_at IS NULL'}
      ORDER BY created_at DESC`,
    [userId]
  );
  const cats = r.rows.filter((g) => g.source_type === 'category').map((g) => g.source_ref);
  const financials = await getLiveFinancials(userId, { categories: cats }).catch(() => ({}));
  return r.rows.map((row) => withProgress(row, financials));
}

async function getGoal(id, userId) {
  const r = await pool.query(`SELECT * FROM goals WHERE id = $1 AND user_id = $2`, [id, userId]);
  return r.rows[0] || null;
}

function refCategories(body, existing) {
  const ref = body && body.source_ref !== undefined ? body.source_ref : existing && existing.source_ref;
  return ref ? [String(ref)] : [];
}

async function createGoal(userId, body) {
  const financials = await getLiveFinancials(userId, { categories: refCategories(body) }).catch(() => ({}));
  const g = normalize(body, financials, { isCreate: true });
  const r = await pool.query(
    `INSERT INTO goals
       (user_id, name, category, description, source_type, source_ref, target_kind, target_pct,
        target_amount, current_amount, baseline_amount, target_date, owner, monthly_amount,
        show_in_forecast, archived_at, reached_at, type, target, current)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     RETURNING *`,
    [userId, g.name, g.category, g.description, g.source_type, g.source_ref, g.target_kind, g.target_pct,
     g.target_amount, g.current_amount, g.baseline_amount, g.target_date, g.owner, g.monthly_amount,
     g.show_in_forecast, g.archived_at, g.reached_at,
     // keep legacy columns populated for backward compat with any old reader
     g.category || 'Save', g.target_amount, g.current_amount]
  );
  return withProgress(r.rows[0], financials);
}

async function updateGoal(id, userId, body) {
  const existing = await getGoal(id, userId);
  if (!existing) return null;
  const financials = await getLiveFinancials(userId, { categories: refCategories(body, existing) }).catch(() => ({}));
  const g = normalize(body, financials, { isCreate: false, existing });
  const r = await pool.query(
    `UPDATE goals SET name=$3, category=$4, description=$5, source_type=$6, source_ref=$7, target_kind=$8,
            target_pct=$9, target_amount=$10, current_amount=$11, baseline_amount=$12,
            target_date=$13, owner=$14, monthly_amount=$15, show_in_forecast=$16,
            archived_at=$17, reached_at=$18, target=$10, current=$11, updated_at=NOW()
       WHERE id=$1 AND user_id=$2 RETURNING *`,
    [id, userId, g.name, g.category, g.description, g.source_type, g.source_ref, g.target_kind,
     g.target_pct, g.target_amount, g.current_amount, g.baseline_amount, g.target_date, g.owner,
     g.monthly_amount, g.show_in_forecast, g.archived_at, g.reached_at]
  );
  return r.rows[0] ? withProgress(r.rows[0], financials) : null;
}

async function deleteGoal(id, userId) {
  await pool.query(`DELETE FROM goals WHERE id = $1 AND user_id = $2`, [id, userId]);
}

// What the New goal flow needs: accounts with live balances and the totals.
async function getGoalContext(userId) {
  const accounts = await listGoalAccounts(userId).catch(() => []);
  const fin = await getLiveFinancials(userId, { accounts }).catch(() => null);
  const totals = fin
    ? { cash: fin.cash, investments: fin.investments, super: fin.super, debts: fin.debts, net_worth: fin.netWorth }
    : { cash: 0, investments: 0, super: 0, debts: 0, net_worth: 0 };
  const hasAccounts = accounts.length > 0 || totals.super > 0 || totals.investments > 0 || totals.net_worth !== 0;
  return { accounts, totals, hasAccounts };
}

module.exports = {
  listGoals, getGoal, createGoal, updateGoal, deleteGoal,
  getLiveFinancials, getGoalContext, listGoalAccounts, categoryTotals, normalize, withProgress,
  SOURCE_TYPES, OWNERS, ACCOUNT_REF,
};
