'use strict';
// Preview mock for GET /api/v1/home (HEL-171). It asks the other preview
// endpoints and joins their answers, so Home shows the same sample data.
const SECTIONS = {
  profile: '/profile',
  equity: '/equity/net-worth',
  typed: '/wealth-summary',
  snapshots: '/snapshots?days=366',
  performance: '/investment-performance',
  forecast: '/cashflow-forecast',
  risks: '/cash-risks',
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

module.exports = function registerHomeMocks(app) {
  app.get('/api/v1/home', async (req, res) => {
    const base = `http://127.0.0.1:${req.socket.localPort}/api/v1`;
    // The other mocks read ?spend=empty from the page address.
    const headers = req.headers.referer ? { referer: req.headers.referer } : {};
    const get = (path) => fetch(base + path, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const entries = async (paths) => Object.fromEntries(await Promise.all(
      Object.entries(paths).map(async ([name, path]) => [name, await get(path)])));
    const [parts, accounts, transactions] = await Promise.all([
      entries(SECTIONS), entries(Object.fromEntries(Object.entries(ACCOUNTS).map(([k, t]) => [k, `/${t}`]))),
      get(`/transactions?from=${encodeURIComponent(req.query.from || '')}`),
    ]);
    const { equity, typed, forecast, risks, settings, recurring, ...rest } = parts;
    res.json({
      ...rest,
      accounts: Object.fromEntries(Object.entries(accounts).map(([k, rows]) => [k, Array.isArray(rows) ? rows : []])),
      equity: equity?.accounts ?? [],
      typed: typed?.components?.typed ?? null,
      cash: { forecast, risks },
      settings: settings?.settings ?? null,
      recurring: recurring?.recurring ?? null,
      transactions,
      errors: [],
    });
  });
};
