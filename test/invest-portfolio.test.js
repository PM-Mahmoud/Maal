'use strict';
// Deterministic tests for services/invest-portfolio.js with stubbed db/market
// (no database, no network). Also checks the router's auth guard and 400s.
const assert = require('assert');
const { createInvestService, todayIso } = require('../services/invest-portfolio');

const NOW = new Date('2026-11-30T01:00:00Z'); // Mon 12:00 AEDT, ASX open
assert.equal(todayIso(NOW), '2026-11-30');

const seen = [];
const rows = [
  { id: 7, name: 'Vanguard Australian Shares', kind: 'etf', ticker: 'VAS.AX', units: '10', value: '1000', cost_basis: '900', currency: 'AUD', source: 'manual',
    manual_symbol: 'VAS.AX', manual_account: 'CommSec', manual_unit_cost: '90', manual_last_price: '100', manual_purchase_date: '2025-07-01' },
  { id: 8, name: 'Crypto wallet', kind: 'crypto', ticker: 'BTC', units: '0.01', value: '1500', cost_basis: '1000', currency: 'AUD', source: 'manual' },
];
const created = [];
const db = {
  listHoldingRows: async (userId) => { seen.push(['rows', userId]); return rows; },
  listInvestSeries: async (userId, days) => {
    seen.push(['series', userId, days]);
    return [
      { date: '2026-10-15', value: 1800 },
      { date: '2026-11-01', value: 2000 },
      { date: '2026-11-29', value: 2400 },
    ];
  },
  listManualAccountNames: async (userId) => { seen.push(['accounts', userId]); return ['CommSec']; },
  createManualHolding: async (userId, h, figures) => { created.push({ userId, h, figures }); return '99'; },
  deleteManualHolding: async (userId, id) => userId === 42 && id === '7',
  updateManualHolding: async (userId, id, h, figures) => { updated.push({ userId, id, h, figures }); return true; },
};
const updated = [];
const quoteCalls = [];
const market = {
  BENCHMARKS: [{ key: 'sp500', label: 'S&P 500', symbol: 'SPY', tracks: 'S&P 500 (ETF proxy)' }, { key: 'au', label: 'Australian shares', symbol: 'EWA', tracks: 'x' }],
  quotable: (symbol, kind) => !!symbol && kind !== 'crypto',
  getQuotesFor: async (items) => {
    quoteCalls.push(items.map((i) => i.symbol));
    return { 'VAS.AX': { price: 110, percent: 10, currency: 'AUD' } };
  },
  getMetricsFor: async () => ({ 'VAS.AX': { pe: 18.2, market_cap: null, avg_volume: 1000, week52_change_pct: 7.5 } }),
  getDailyCloses: async (symbol) => (symbol === 'SPY'
    ? [{ date: '2026-11-03', value: 500 }, { date: '2026-11-27', value: 510 }]
    : []),
};
const svc = createInvestService({
  db, market, now: () => NOW,
  riskProfile: async (userId) => (userId === 42 ? { profile: 'growth', label: 'Growth', summary: 'Higher risk, higher potential return' } : null),
});

(async () => {
  // Overview (stored values)
  const o = await svc.overview(42, { range: '1M' });
  assert.ok(seen.every((s) => s[1] === 42), 'every query is scoped to the session user');
  assert.equal(o.connected, true);
  assert.equal(o.market.open, true);
  assert.equal(o.total, 2500);
  assert.deepEqual(o.series.map((p) => p.date), ['2026-11-01', '2026-11-29', '2026-11-30']);
  assert.equal(o.series[o.series.length - 1].value, 2500); // ends on the headline total
  assert.deepEqual(o.change, { amount: 500, pct: 25, holdings_changed: false });
  assert.deepEqual(o.allocation.map((a) => [a.key, a.pct]), [['crypto', 60], ['etf', 40]]);
  assert.deepEqual(o.top_movers.map((m) => m.symbol), ['VAS.AX']);
  assert.deepEqual(o.largest.map((m) => m.id), ['8', '7']);
  assert.equal(o.risk.profile, 'growth');
  assert.deepEqual(o.accounts.map((a) => a.name), ['Manual holdings', 'CommSec']);
  assert.equal(o.live, false);

  // Live estimate: VAS at $110 × 10 units
  const l = await svc.overview(42, { range: '1M', live: true });
  assert.equal(l.total, 2600);
  assert.equal(l.stored_total, 2500);
  assert.equal(l.live, true);

  // Holding 8 was added on 29 Nov: only holding 7's move is growth. VAS live
  // at $1,100 is up $100 on the day; a linked account keeps its own key.
  const added = createInvestService({
    db: {
      ...db,
      listInvestAccountSeries: async (userId, references, n) => {
        seen.push(['by-account', userId, n]);
        assert.deepEqual(references, []);
        return { '2026-11-01': { 'investment:7': 800 }, '2026-11-29': { 'investment:7': 1000, 'investment:8': 1500 } };
      },
    }, market, now: () => NOW,
  });
  assert.deepEqual((await added.overview(42, { range: '1M' })).change, { amount: 200, pct: 25, holdings_changed: true });
  assert.equal((await added.overview(42, { range: '1M', live: true })).change.amount, 300);
  assert.equal((await added.benchmarks(42, { range: '1M' })).series[0].change_pct, 25);
  // A holding kept out of net worth is never in the snapshots: not a change
  const hidden = createInvestService({
    db: {
      ...db,
      listHoldingRows: async () => rows.map((r) => ({ ...r, include_in_net_worth: r.id !== 8 })),
      listInvestSeries: async () => [{ date: '2026-11-01', value: 800 }, { date: '2026-11-29', value: 1000 }],
      listInvestAccountSeries: async () => ({ '2026-11-01': { 'investment:7': 800 }, '2026-11-29': { 'investment:7': 1000 } }),
    }, market, now: () => NOW,
  });
  assert.deepEqual((await hidden.overview(42, { range: '1M' })).change, { amount: 200, pct: 25, holdings_changed: false });
  // Nor money paid in: only holding 7 is on the chart, and All says one is left out
  const hidden1M = (await hidden.overview(42, { range: '1M' })).paid_in;
  assert.deepEqual([hidden1M.base.map((p) => p.value), hidden1M.growth], [[800, 800, 800], 200]);
  assert.equal((await hidden.overview(42, { range: 'ALL' })).paid_in.missing, 1);
  // Benchmarks for All start when the member first had a balance, not on a $0 day
  const late = createInvestService({ db: { ...db, listInvestSeries: async () => [{ date: '2025-01-01', value: 0 }, { date: '2026-11-01', value: 800 }] }, market, now: () => NOW });
  assert.equal((await late.benchmarks(42, { range: 'ALL' })).start, '2026-11-01');
  assert.ok(seen.every((s) => s[1] === 42));

  // Bad range falls back to 1M; empty user → not connected, no fabricated point
  const emptySvc = createInvestService({ db: { ...db, listHoldingRows: async () => [], listInvestSeries: async () => [] }, market, now: () => NOW });
  const e = await emptySvc.overview(5, { range: '5D' });
  assert.equal(e.range, '1M');
  assert.equal(e.paid_in, null);
  assert.equal((await emptySvc.overview(5, { range: 'ALL' })).paid_in, null);

  // All time: every balance on record, against the cost price of what is held
  const all = await svc.overview(42, { range: 'ALL' });
  assert.equal(all.range, 'ALL');
  assert.equal(all.series[0].date, '2026-10-15');
  assert.deepEqual([all.paid_in.amount, all.paid_in.growth, all.paid_in.missing], [1900, 600, 0]);
  assert.equal((await svc.benchmarks(42, { range: 'ALL' })).start, '2026-10-15');

  assert.equal(e.connected, false);
  assert.deepEqual(e.series, []);
  assert.equal(e.risk, null);

  // Holdings list carries pro metrics and manual account names
  const hl = await svc.holdingsList(42);
  assert.equal(hl.holdings.find((h) => h.symbol === 'VAS.AX').metrics.pe, 18.2);
  assert.deepEqual(hl.manual_accounts, ['CommSec']);
  // Both are hand-entered: 8 was saved by the earlier manual asset form (no side row).
  assert.deepEqual(hl.holdings.map((h) => [h.id, h.editable]).sort(), [['7', true], ['8', true]]);

  // Benchmarks: portfolio rebased from snapshots, SPY rebased, missing EWA → null
  const b = await svc.benchmarks(42, { range: '1M' });
  assert.equal(b.start, '2026-10-30');
  assert.deepEqual(b.series.map((s) => [s.key, s.change_pct]), [['portfolio', 20], ['sp500', 2], ['au', null]]);

  // Add manual holding: validation errors, then AUD listing priced by quote
  const bad = await svc.addManualHolding(42, { symbol: '', units: -1 });
  assert.ok(bad.errors.symbol && bad.errors.units);
  const ok = await svc.addManualHolding(42, { symbol: 'vas.ax', name: 'Vanguard Australian Shares', units: 5, unit_cost: 95, kind: 'etf' });
  assert.deepEqual(ok, { id: '99', symbol: 'VAS.AX', value: 550 });
  assert.equal(created[0].userId, 42);
  assert.equal(created[0].figures.cost_whole, 475);
  // US listing: not priced by a USD quote, valued at cost in AUD
  await svc.addManualHolding(42, { symbol: 'AAPL', units: 2, unit_cost: 300, kind: 'stock' });
  assert.equal(created[1].figures.value, 600);
  // No price and no cost → cannot value
  const unpriced = await svc.addManualHolding(42, { symbol: 'AAPL', units: 2, kind: 'stock' });
  assert.ok(unpriced.errors.unit_cost);

  // Overview rows carry per-unit price and today's per-unit move (AUD):
  // live VAS at $110 after +10% today moved $10 a unit, $100 across 10 units.
  const lm = l.top_movers.find((m) => m.symbol === 'VAS.AX');
  assert.equal(lm.price, 110);
  assert.equal(lm.day_price_change, 10);
  assert.equal(lm.day_change, 100);

  // Edit a manual holding: listing kept, figures from the stored last price
  const up = await svc.updateManualHolding(42, '7', { units: 12, unit_cost: 95, purchase_date: '2025-08-01', account_name: 'CommSec' });
  assert.deepEqual(up, { id: '7', symbol: 'VAS.AX', value: 1200 });
  assert.equal(updated[0].userId, 42);
  assert.equal(updated[0].h.symbol, 'VAS.AX');
  assert.equal(updated[0].h.kind, 'etf');
  assert.equal(updated[0].figures.cost_whole, 1140);
  const upBad = await svc.updateManualHolding(42, '7', { units: 0 });
  assert.ok(upBad.errors.units);
  const upFuture = await svc.updateManualHolding(42, '7', { units: 1, purchase_date: '2027-01-01' });
  assert.ok(upFuture.errors.purchase_date);
  // A holding from the earlier manual form (no side row) can be edited: its
  // ticker is kept, and so is its known value ($1,500 for 0.01).
  const legacy = await svc.updateManualHolding(42, '8', { units: 0.02, unit_cost: 90000, account_name: 'Wallet' });
  assert.deepEqual(legacy, { id: '8', symbol: 'BTC', value: 3000 });
  assert.equal(updated[1].h.account_name, 'Wallet');
  assert.equal(updated[1].figures.price, 150000);
  // Correcting the price paid on a holding with no market price corrects its value
  rows.push({ id: 10, name: 'Telstra', kind: 'stock', ticker: 'TLS.AX', units: '10', value: '4000', cost_basis: '4000', currency: 'AUD', source: 'manual',
    manual_id: 10, manual_symbol: 'TLS.AX', manual_unit_cost: '400', manual_last_price: '400' });
  assert.equal((await svc.updateManualHolding(42, '10', { units: 10, unit_cost: 4 })).value, 40);
  assert.equal(updated.pop().figures.price, 4);
  assert.ok((await svc.updateManualHolding(42, '10', { units: 1e12, unit_cost: 1e9 })).errors.units);
  rows.pop();
  // A total saved on Accounts with no units is spread over the units entered
  rows.push({ id: 12, name: 'Telstra', kind: 'stock', ticker: 'TLS.AX', units: '0', value: '5000', cost_basis: '5000', currency: 'AUD', source: 'manual' });
  assert.equal((await svc.updateManualHolding(42, '12', { units: 10, unit_cost: 300 })).value, 5000);
  assert.deepEqual([updated[updated.length - 1].figures.price, updated.pop().figures.cost_whole], [500, 3000]);
  assert.equal((await svc.updateManualHolding(42, '12', { units: 3 })).value, 5000);
  updated.pop(); rows.pop();
  // No price paid and no stored value: cannot value it
  rows.push({ id: 11, name: 'Old form', kind: 'stock', ticker: 'OLD', units: '1', value: '0', cost_basis: '0', currency: 'AUD', source: 'manual' });
  assert.ok((await svc.updateManualHolding(42, '11', { units: 1 })).errors.unit_cost);
  rows.pop();
  // Bank-feed rows and unknown ids cannot be edited
  rows.push({ id: 9, name: 'Old feed portfolio', kind: 'other', ticker: null, units: '0', value: '500', cost_basis: '0', currency: 'AUD', source: 'basiq', account_reference: 'basiq:1' });
  assert.equal(await svc.updateManualHolding(42, '9', { units: 1, unit_cost: 1 }), null);
  assert.equal(await svc.updateManualHolding(42, '404', { units: 1 }), null);
  rows.pop();

  // Delete is scoped by user
  assert.equal(await svc.deleteManualHolding(42, '7'), true);
  assert.equal(await svc.deleteManualHolding(43, '7'), false);

  // Router: auth guard and validation
  const express = require('express');
  const { createInvestRouter } = require('../routes/invest');
  const app = express();
  app.use((req, _res, next) => { req.session = req.headers['x-user'] ? { userId: Number(req.headers['x-user']) } : {}; next(); });
  app.use('/api', createInvestRouter(() => svc));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/v1/invest`;
  try {
    assert.equal((await fetch(`${base}/overview`)).status, 401);
    const r1 = await fetch(`${base}/overview?range=3M`, { headers: { 'x-user': '42' } });
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).range, '3M');
    const r2 = await fetch(`${base}/holdings`, { method: 'POST', headers: { 'x-user': '42', 'content-type': 'application/json' }, body: JSON.stringify({ symbol: '' }) });
    assert.equal(r2.status, 400);
    assert.ok((await r2.json()).fields.symbol);
    assert.equal((await fetch(`${base}/holdings/abc`, { method: 'DELETE', headers: { 'x-user': '42' } })).status, 400);
    const put = (id, body) => fetch(`${base}/holdings/${id}`, { method: 'PUT', headers: { 'x-user': '42', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await put('abc', { units: 1 })).status, 400);
    assert.equal((await put('404', { units: 1 })).status, 404);
    const p1 = await put('7', { units: -2 });
    assert.equal(p1.status, 400);
    assert.ok((await p1.json()).fields.units);
    assert.equal((await put('7', { units: 3, unit_cost: 90 })).status, 200);
    assert.equal((await fetch(`${base}/holdings/7`, { method: 'DELETE', headers: { 'x-user': '43' } })).status, 404);
    assert.equal((await fetch(`${base}/holdings/7`, { method: 'DELETE', headers: { 'x-user': '42' } })).status, 200);
  } finally {
    server.close();
  }
  console.log('invest-portfolio tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
