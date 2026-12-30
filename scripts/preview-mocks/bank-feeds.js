'use strict';
// Bank connections. Closed by default, like production. Open any app page with
// ?bank=<scenario> to preview one; it holds until the server restarts:
//   open       can connect, nothing connected yet
//   importing  back from the bank, first import running (done after 6 seconds)
//   connected  two banks, one of them also added by hand
//   ending     one bank's permission ends in 9 days
//   ended      one bank has stopped, the other still shares
//   reconnect  all sharing has ended
//   delayed    the last import failed
//   off        back to closed
const DAY = 86400000;
const SCENARIOS = ['open', 'importing', 'connected', 'ending', 'ended', 'reconnect', 'delayed', 'off'];
const inDays = (n) => new Date(Date.now() + n * DAY).toISOString();

module.exports = function registerBankFeedMocks(app) {
  let scenario = 'off';
  let since = 0;
  const hiddenByHand = new Set();
  const set = (next) => { scenario = next; since = Date.now(); hiddenByHand.clear(); };
  app.use((req, _res, next) => {
    let asked = req.query.bank;
    if (!asked && req.headers.referer) { try { asked = new URL(req.headers.referer).searchParams.get('bank'); } catch { /* no page */ } }
    if (SCENARIOS.includes(asked) && asked !== scenario) set(asked);
    next();
  });

  app.get('/api/v1/bank-feeds', (_req, res) => {
    if (scenario === 'off') return res.json({ available: false, provider: null, connection: null });
    if (scenario === 'open') return res.json({ available: true, provider: 'bankfeed-a', connection: null });
    const importing = scenario === 'importing' && Date.now() - since < 6000;
    const state = importing ? 'importing' : ['reconnect', 'delayed'].includes(scenario) ? scenario : 'connected';
    const banks = importing ? [] : [
      { name: 'Commonwealth Bank', accounts: 3, expires_at: scenario === 'reconnect' ? inDays(-3) : inDays(340) },
      ...(scenario === 'ended' ? [] : [{ name: 'ING', accounts: 1, expires_at: scenario === 'reconnect' ? inDays(-3) : inDays(scenario === 'ending' ? 9 : 200) }]),
    ];
    res.json({
      available: true, provider: 'bankfeed-a',
      connection: {
        state, connected_at: inDays(-25), updated_at: importing ? null : inDays(scenario === 'reconnect' ? -3 : 0), banks,
        ended: scenario === 'ended' ? [{ name: 'ING', ended_at: inDays(-2) }] : [],
      },
    });
  });
  app.get('/bank-feeds/:provider/connect', (_req, res) => { set('importing'); res.redirect('/app/accounts/connect?bankfeed=connected'); });
  app.post('/api/v1/bank-feeds/:provider/disconnect', (_req, res) => { set('open'); res.json({ ok: true, connected: false }); });

  const at = { created_at: inDays(-25), updated_at: inDays(0), source: 'connected', include_in_net_worth: true };
  const byHand = { id: 41, label: 'Everyday', institution: 'CommBank', account_type: 'transaction', balance: 4210, source: 'manual', created_at: inDays(-200) };
  const live = () => !['off', 'open'].includes(scenario) && !(scenario === 'importing' && Date.now() - since < 6000);
  app.get('/api/v1/cash_accounts', (_req, res, next) => {
    if (!live()) return next();
    at.updated_at = inDays(scenario === 'reconnect' ? -3 : 0);
    res.json([
      { ...byHand, include_in_net_worth: !hiddenByHand.has('41') },
      { ...at, id: 51, label: 'Smart Access', institution: 'Commonwealth Bank', account_type: 'transaction', balance: 4382, account_reference: 'bankfeed-a:a1', account_ending: '1041' },
      { ...at, id: 52, label: 'NetBank Saver', institution: 'Commonwealth Bank', account_type: 'savings', balance: 26150, account_reference: 'bankfeed-a:a2' },
      ...(scenario === 'ended' ? [] : [{ ...at, id: 53, label: 'Savings Maximiser', institution: 'ING', account_type: 'savings', balance: 18600, account_reference: 'bankfeed-a:a3' }]),
    ]);
  });
  app.get('/api/v1/debts', (_req, res, next) => {
    if (!live()) return next();
    res.json([{ ...at, id: 54, label: 'Home loan', institution: 'Commonwealth Bank', kind: 'mortgage', balance: 512400, account_reference: 'bankfeed-a:a4' }]);
  });
  app.patch('/api/v1/account-preferences/cash_accounts/41', (_req, res) => { hiddenByHand.add('41'); res.json({ ...byHand, include_in_net_worth: false }); });
};
