'use strict';
// Preview mocks for GET /api/v1/home/page, /api/v1/spending/totals and
// /api/v1/transactions/rows. They work
// from the other preview endpoints, so every page shows the same sample data.
const SECTIONS = {
  profile: '/profile',
  equity: '/equity/net-worth',
  typed: '/wealth-summary',
  snapshots: '/snapshots?days=366',
  score: '/score',
  estimates: '/home-insights',
  budgets: '/budgets',
  settings: '/spending-settings',
  goals: '/goals',
  recurring: '/transactions/recurring',
  family: '/preview-family',
};
const ACCOUNTS = {
  cash: 'cash_accounts', investments: 'investments', super: 'super_accounts',
  properties: 'properties', debts: 'debts', other: 'other_assets',
};

const reader = (req) => {
  const base = `http://127.0.0.1:${req.socket.localPort}/api/v1`;
  // The other mocks read ?spend=empty from the page address.
  const headers = req.headers.referer ? { referer: req.headers.referer } : {};
  return (path) => fetch(base + path, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
};

const SOURCES = { manual: 'm', rule: 'r', learned: 'l', auto: 'a' };
const META = ['hidden', 'reviewed', 'reviewed_at', 'note', 'merchant_name', 'description_override'];
/** Full rows in the columns of db/transaction-rows.js. */
function packRows(rows, { from, limit, firstDay }) {
  const day = (t) => String((Date.parse(String(t.post_date).slice(0, 10)) - Date.parse(from)) / 86400000);
  const column = (pick) => rows.map((t) => pick(t) ?? '').join('\n');
  const some = (pick) => Object.fromEntries(rows.map((t) => [t.id, pick(t)]).filter(([, value]) => value));
  return {
    from, limit, first_day: firstDay,
    ids: column((t) => t.id), days: column(day), amounts: column((t) => t.amount), accounts: column((t) => t.account_reference),
    groups: column((t) => t.category_group), categories: column((t) => t.category), descriptions: rows.map((t) => t.description ?? null),
    sources: rows.map((t) => SOURCES[t.category_source] ?? '-').join(''), own: rows.map((t) => (t.own_entry ? 1 : 0)).join(''),
    learned: some((t) => t.category_confidence), moves: some((t) => t.relationship_type && [t.relationship_type, 1]), excluded: some((t) => t.account_excluded && 1),
    meta: some((t) => { const meta = META.filter((name) => t[name]); return meta.length && Object.fromEntries(meta.map((name) => [name, t[name]])); }),
    tags: some((t) => t.tags?.length && t.tags), splits: some((t) => t.splits?.length && t.splits),
  };
}

module.exports = function registerHomeMocks(app) {
  app.get('/api/v1/home/page', async (req, res) => {
    const { homeSpending } = await import('../../shared/home-spending.mjs');
    const { homeBudgetFrom } = await import('../../shared/home-budget.mjs');
    const { packHistory } = await import('../../shared/net-worth-history.mjs');
    const get = reader(req);
    const entries = async (paths) => Object.fromEntries(await Promise.all(
      Object.entries(paths).map(async ([name, path]) => [name, await get(path)])));
    const [parts, accounts, transactions] = await Promise.all([
      entries(SECTIONS), entries(Object.fromEntries(Object.entries(ACCOUNTS).map(([k, t]) => [k, `/${t}`]))), get('/transactions'),
    ]);
    const settings = parts.settings?.settings ?? null;
    const today = new Date(`${req.query.today}T00:00:00`);
    const goals = Array.isArray(parts.goals) ? parts.goals : parts.goals?.goals ?? [];
    res.json({
      name: parts.profile?.display_name ?? null,
      accounts: Object.fromEntries(Object.entries(accounts).map(([k, rows]) => [k, Array.isArray(rows) ? rows : []])),
      equity: parts.equity?.accounts ?? [],
      typed: parts.typed?.components?.typed ?? null,
      history: packHistory(Array.isArray(parts.snapshots) ? parts.snapshots : []),
      spending: { any: !!transactions?.length, ...homeSpending(transactions ?? [], today, settings?.excluded_groups) },
      budget: homeBudgetFrom({ budgets: parts.budgets, settings, transactions, recurring: parts.recurring?.recurring, today }).budget,
      score: parts.score,
      estimates: parts.estimates,
      goals: { count: goals.length, newest: goals.slice(0, 3) },
      family: parts.family,
      errors: [],
    });
  });
  app.get('/api/v1/transactions/rows', async (req, res) => {
    const { from, to, category, latest } = req.query;
    const range = require('../../lib/report-views').validateRange(from, to);
    if (range.error) return res.status(400).json({ error: range.error });
    const answer = await reader(req)(`/reports/transactions?from=${from}&to=${to}`);
    if (!answer) return res.status(500).json({ error: "Couldn't load transactions" });
    const limit = Number(latest) || 20000;
    const rows = answer.transactions.filter((t) => !category || t.category_group === category || t.splits?.some((part) => part.category_group === category))
      .sort((a, b) => String(b.post_date).localeCompare(String(a.post_date)));
    // One row over the limit says that there are more.
    const shown = answer.truncated ? rows.length - 1 : limit;
    return res.json(packRows(rows.slice(0, shown + 1), { from, limit: shown, firstDay: answer.first_day }));
  });
  app.get('/api/v1/spending/totals', async (req, res) => {
    const { effectiveTransactions } = await import('../../shared/transaction-splits.mjs');
    const { txnDay } = await import('../../shared/spending-overview.mjs');
    const { from } = req.query;
    const all = (await reader(req)(`/transactions?from=${encodeURIComponent(from)}`) ?? []).filter((t) => txnDay(t) >= from);
    const rows = effectiveTransactions(all);
    res.json({
      from, any: all.length > 0, last: rows.map(txnDay).sort().at(-1) ?? null,
      totals: rows.map((t) => [t.category_group ?? null, t.category ?? null, t.relationship_type ? 1 : 0,
        String((Date.parse(txnDay(t)) - Date.parse(from)) / 86400000), String(Math.round(Number(t.amount) * 100))]),
    });
  });
};
