'use strict';
// Static-preview mocks for the Invest part (redesign session 3).
// Runs the real service (services/invest-portfolio.js) over in-memory rows and
// canned quotes, so the preview shows exactly what the API would compute.
// Open a page with ?invest_empty=1 to see the empty (not connected) state.
const express = require('express');
const { createInvestService } = require('../../services/invest-portfolio');
const { searchFallbackSymbols, listingCurrency } = require('../../lib/invest-holdings');

module.exports = function register(app) {
  let nextId = 100;
  const rows = [
    row(1, 'Vanguard Australian Shares Index ETF', 'etf', 'VAS.AX', 182, 98.12, 104.55, 'CommSec', '2023-08-14'),
    row(2, 'Vanguard MSCI Index International Shares ETF', 'etf', 'VGS.AX', 140, 112.4, 138.92, 'CommSec', '2023-08-14'),
    row(3, 'Commonwealth Bank of Australia', 'stock', 'CBA.AX', 40, 101.2, 158.31, 'CommSec', '2022-03-02'),
    row(4, 'BHP Group', 'stock', 'BHP.AX', 120, 44.8, 39.92, 'SelfWealth', '2024-01-18'),
    row(5, 'Betashares Nasdaq 100 ETF', 'etf', 'NDQ.AX', 210, 38.9, 51.06, 'SelfWealth', '2024-05-07'),
    row(6, 'Bitcoin', 'crypto', 'BTC', 0.0815, 61250, 139820, 'Crypto wallet', '2024-11-21'),
    row(7, 'Ethereum', 'crypto', 'ETH', 1.6, 3910, 5228, 'Crypto wallet', '2025-02-10'),
    row(8, 'Unlisted co-op shares', 'other', 'COOP', 50, null, 24, 'SelfWealth', null),
  ];
  const quotes = {
    'VAS.AX': { price: 104.55, percent: 0.84, currency: 'AUD' },
    'VGS.AX': { price: 138.92, percent: -0.42, currency: 'AUD' },
    'CBA.AX': { price: 158.31, percent: 1.37, currency: 'AUD' },
    'BHP.AX': { price: 39.92, percent: -2.18, currency: 'AUD' },
    'NDQ.AX': { price: 51.06, percent: 3.05, currency: 'AUD' },
  };
  const metrics = {
    'VAS.AX': { avg_volume: 312000, market_cap: 19_400_000_000, pe: 19.4, week52_change_pct: 9.82 },
    'VGS.AX': { avg_volume: 254000, market_cap: 11_100_000_000, pe: 23.1, week52_change_pct: 17.45 },
    'CBA.AX': { avg_volume: 2_310_000, market_cap: 264_900_000_000, pe: 27.8, week52_change_pct: 21.6 },
    'BHP.AX': { avg_volume: 8_920_000, market_cap: 202_400_000_000, pe: 11.2, week52_change_pct: -12.4 },
    'NDQ.AX': { avg_volume: 640000, market_cap: 6_800_000_000, pe: null, week52_change_pct: 24.9 },
  };

  function row(id, name, kind, symbol, units, unitCost, price, account, date) {
    const value = Math.round(units * price);
    return {
      id, name, kind, ticker: symbol, units: String(units), value: String(value), cost_basis: unitCost === null ? null : String(Math.round(units * unitCost)),
      currency: 'AUD', source: 'manual', manual_symbol: symbol, manual_account: account,
      manual_unit_cost: unitCost === null ? null : String(unitCost), manual_last_price: String(price), manual_purchase_date: date,
      institution: account === 'Crypto wallet' ? null : account, updated_at: new Date(Date.now() - id * 7 * 60000).toISOString(),
    };
  }

  // Deterministic daily investments balance for the last ~400 days.
  function history(total) {
    const out = [];
    const today = new Date();
    let v = total * 0.78;
    let seed = 7;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let d = 400; d >= 1; d--) {
      const date = new Date(today.getTime() - d * 86400000).toISOString().slice(0, 10);
      v *= 1 + (rand() - 0.47) * 0.018;
      out.push({ date, value: Math.round(v) });
    }
    const scale = total / out[out.length - 1].value;
    return out.map((p, i) => ({ date: p.date, value: Math.round(p.value * (0.94 + 0.06 * (i / out.length)) * scale) }));
  }
  function closes(symbol, from, drift) {
    const out = [];
    let v = 100;
    let seed = symbol.charCodeAt(0) * 31 + symbol.length;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const start = new Date(`${from}T00:00:00Z`);
    for (let t = start.getTime(); t <= Date.now(); t += 86400000) {
      const day = new Date(t).getUTCDay();
      if (day === 0 || day === 6) continue;
      v *= 1 + (rand() - 0.5 + drift) * 0.016;
      out.push({ date: new Date(t).toISOString().slice(0, 10), value: v });
    }
    return out;
  }

  const empty = (req) => {
    const referer = new URL(req.get('Referer') || '/', 'http://localhost');
    return req.query.invest_empty === '1' || referer.searchParams.get('invest_empty') === '1';
  };
  const serviceFor = (req) => {
    const list = empty(req) ? [] : rows;
    const total = list.reduce((a, r) => a + Number(r.units) * Number(r.manual_last_price), 0);
    return createInvestService({
      db: {
        listHoldingRows: async () => list,
        listInvestSeries: async (_u, days) => (list.length ? history(total).slice(-days) : []),
        // Holdings join the record one after another over 400 days, so money paid in steps up.
        listInvestAccountSeries: async (_u, _refs, days) => Object.fromEntries((list.length ? history(total).slice(-days) : []).map((p, i, all) => {
          const day = 400 - (all.length - i);
          const held = list.filter((r, k) => day >= Math.max(0, k - 2) * 60);
          const share = p.value / total;
          return [p.date, Object.fromEntries(held.map((r) => [`investment:${r.id}`, Math.round(Number(r.value) * share)]))];
        })),
        listManualAccountNames: async () => [...new Set(list.map((r) => r.manual_account))].sort(),
        createManualHolding: async (_u, h, f) => {
          const id = nextId++;
          rows.push({
            id, name: h.name, kind: h.kind, ticker: h.symbol, units: String(h.units), value: String(f.value_whole), cost_basis: String(f.cost_whole),
            currency: 'AUD', source: 'manual', manual_symbol: h.symbol, manual_account: h.account_name,
            manual_unit_cost: h.unit_cost === null ? null : String(h.unit_cost), manual_last_price: String(f.price),
            manual_purchase_date: h.purchase_date, institution: null, updated_at: new Date().toISOString(),
          });
          return String(id);
        },
        updateManualHolding: async (_u, id, h, f) => {
          const r = rows.find((x) => String(x.id) === String(id));
          if (!r) return false;
          Object.assign(r, {
            units: String(h.units), value: String(f.value_whole), cost_basis: String(f.cost_whole), manual_account: h.account_name,
            manual_unit_cost: h.unit_cost === null ? null : String(h.unit_cost), manual_last_price: String(f.price), manual_purchase_date: h.purchase_date,
          });
          return true;
        },
        deleteManualHolding: async (_u, id) => {
          const i = rows.findIndex((r) => String(r.id) === String(id));
          if (i < 0) return false;
          rows.splice(i, 1);
          return true;
        },
      },
      market: {
        BENCHMARKS: require('../../services/invest-market').BENCHMARKS,
        quotable: (s, k) => !!s && k !== 'crypto',
        getQuotesFor: async (items) => Object.fromEntries(items.filter((i) => quotes[i.symbol]).map((i) => [i.symbol, quotes[i.symbol]])),
        getMetricsFor: async (items) => Object.fromEntries(items.filter((i) => metrics[i.symbol]).map((i) => [i.symbol, metrics[i.symbol]])),
        getDailyCloses: async (symbol, from) => closes(symbol, from, { EWA: 0.02, SPY: 0.06, QQQ: 0.08, VT: 0.04 }[symbol] || 0),
      },
      riskProfile: async () => ({ profile: 'growth', label: 'Growth', summary: 'Higher risk, higher potential return' }),
    });
  };
  const live = (req) => req.query.live === '1';

  app.get('/api/v1/invest/overview', async (req, res) => res.json(await serviceFor(req).overview(1, { range: String(req.query.range || '1M'), live: live(req) })));
  app.get('/api/v1/invest/holdings', async (req, res) => res.json(await serviceFor(req).holdingsList(1, { live: live(req) })));
  app.get('/api/v1/invest/benchmarks', async (req, res) => res.json(await serviceFor(req).benchmarks(1, { range: String(req.query.range || '1M') })));
  app.get('/api/v1/invest/symbols', (req, res) => res.json(searchFallbackSymbols(String(req.query.q || ''))));
  app.post('/api/v1/invest/holdings', express.json(), async (req, res) => {
    const symbol = String((req.body || {}).symbol || '').toUpperCase();
    if (listingCurrency(symbol) === 'AUD' && !quotes[symbol]) quotes[symbol] = { price: Number(req.body.unit_cost) * 1.04 || 10, percent: 0.6, currency: 'AUD' };
    const result = await serviceFor(req).addManualHolding(1, req.body || {});
    if (result.errors) return res.status(400).json({ error: Object.values(result.errors)[0], fields: result.errors });
    res.status(201).json(result);
  });
  app.put('/api/v1/invest/holdings/:id', express.json(), async (req, res) => {
    const result = await serviceFor(req).updateManualHolding(1, req.params.id, req.body || {});
    if (!result) return res.status(404).json({ error: 'Holding not found.' });
    if (result.errors) return res.status(400).json({ error: Object.values(result.errors)[0], fields: result.errors });
    res.json(result);
  });
  app.delete('/api/v1/invest/holdings/:id', async (req, res) => {
    const ok = await serviceFor(req).deleteManualHolding(1, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Holding not found.' });
    res.json({ ok: true });
  });
};
