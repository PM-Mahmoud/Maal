'use strict';
// Share accounts through SnapTrade. Closed by default, like production. Open
// any app page with ?broker=<scenario>; it holds until the server restarts:
//   open       can connect, nothing connected yet
//   importing  back from the broker, first import running (done after 6 seconds)
//   connected  two brokers, one share also added by hand
//   stopped    one broker needs connecting again
//   delayed    the last import failed
//   off        back to closed
const SCENARIOS = ['open', 'importing', 'connected', 'stopped', 'delayed', 'off'];

module.exports = function registerShareAccountMocks(app) {
  let scenario = 'off';
  let since = 0;
  const set = (next) => { scenario = next; since = Date.now(); };
  app.use((req, _res, next) => {
    let asked = req.path === '/share-accounts/connect' ? null : req.query.broker;
    if (!asked && req.headers.referer) { try { asked = new URL(req.headers.referer).searchParams.get('broker'); } catch { /* no page */ } }
    if (SCENARIOS.includes(asked) && asked !== scenario) set(asked);
    next();
  });
  const importing = () => scenario === 'importing' && Date.now() - since < 6000;
  const live = () => !['off', 'open'].includes(scenario) && !importing();
  const brokers = [
    ...[['commsec', 'CommSec'], ['stake', 'Stake'], ['interactive-brokers', 'Interactive Brokers']].map(([id, name]) => ({ id, name, featured: true, caution: id === 'commsec' })),
    ...['AJ Bell', 'Binance', 'Coinbase', 'DEGIRO', 'eToro', 'Fidelity', 'Kraken', 'moomoo', 'Questrade', 'Robinhood', 'Trading212', 'Vanguard UK', 'Wealthsimple', 'Zerodha']
      .map((name) => ({ id: name.toLowerCase().replace(/ /g, '-'), name, featured: false, caution: false })),
  ];

  app.get('/api/v1/share-accounts', (_req, res) => {
    if (scenario === 'off') return res.json({ available: false, brokers: [], connection: null, duplicates: [] });
    if (scenario === 'open') return res.json({ available: true, brokers, connection: null, duplicates: [] });
    res.json({
      available: true, brokers,
      connection: {
        state: importing() ? 'importing' : scenario === 'delayed' ? 'delayed' : 'connected',
        updated_at: importing() ? null : new Date().toISOString(),
        brokers: importing() ? [] : [
          { id: 'stake', name: 'Stake', accounts: 2, stopped: false },
          { id: 'interactive-brokers', name: 'Interactive Brokers', accounts: 1, stopped: scenario === 'stopped' },
        ],
        left_out: importing() ? 0 : 2,
        other_accounts: importing() ? 0 : 1,
      },
      duplicates: live() ? [{ id: '1', name: 'Vanguard Australian Shares Index ETF', symbol: 'VAS.AX', value: 19028, broker: 'Stake' }] : [],
    });
  });
  app.get('/share-accounts/connect', (_req, res) => { set('importing'); res.redirect('/app/accounts/connect?shares=connected'); });
  app.post('/api/v1/share-accounts/disconnect', (_req, res) => { set('open'); res.json({ ok: true, connected: false }); });
  app.get('/api/v1/investments', (_req, res, next) => {
    if (!live()) return next();
    const at = { source: 'connected', currency: 'AUD', include_in_net_worth: true, updated_at: new Date().toISOString() };
    res.json([
      { id: 1, name: 'Vanguard Australian Shares Index ETF', kind: 'etf', ticker: 'VAS.AX', units: '182', value: 19028, cost_basis: 17858, source: 'manual', currency: 'AUD' },
      { ...at, id: 71, name: 'Vanguard Australian Shares Index ETF', kind: 'etf', ticker: 'VAS.AX', units: '182', value: 19028, cost_basis: 17858, account_reference: 'snaptrade:a1_i1' },
      { ...at, id: 72, name: 'Apple Inc', kind: 'stock', ticker: 'AAPL', units: '12', value: 5210, cost_basis: 3890, account_reference: 'snaptrade:a2_i2' },
    ]);
  });
};
