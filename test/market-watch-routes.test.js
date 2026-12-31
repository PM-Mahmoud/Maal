'use strict';
// Route tests for routes/market-watch.js with stubbed storage and data
// sources: auth guard, user scoping of every watchlist call, input validation.

const assert = require('assert');
const path = require('path');
const http = require('http');
const express = require('express');

const calls = [];
const store = new Map(); // userId -> [{ symbol, name }]
function stub(rel, exports) {
  const file = require.resolve(path.join('..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
}
stub('db/market-watch', {
  WATCHLIST_LIMIT: 2,
  async listWatchlist(userId) { calls.push(['list', userId]); return store.get(userId) || []; },
  async addToWatchlist(userId, symbol, name) {
    calls.push(['add', userId, symbol]);
    const rows = store.get(userId) || [];
    if (rows.length >= 2) return false;
    if (!rows.some((r) => r.symbol === symbol)) rows.push({ symbol, name });
    store.set(userId, rows);
    return true;
  },
  async removeFromWatchlist(userId, symbol) {
    calls.push(['remove', userId, symbol]);
    store.set(userId, (store.get(userId) || []).filter((r) => r.symbol !== symbol));
    return true;
  },
  async listHeldTickers(userId) { calls.push(['held', userId]); return userId === 7 ? ['BHP.AX'] : []; },
  async listPositionRows(userId, tickers, opts) { calls.push(['position', userId, tickers, opts]); return userId === 7 ? [{ units: '10', value: '500', cost_basis: '400' }] : []; },
});
stub('lib/market-watch-sources', {
  hasKey: () => true,
  cached: (_k, _t, fn) => Promise.resolve().then(fn),
  getProfile: async (s) => ({ name: `${s} Ltd`, logo: null, exchange: 'NYSE', currency: 'USD' }),
  getMetrics: async () => null,
  search: async () => [],
  getEarningsCalendar: async () => [{ symbol: 'ZZZ', date: '2026-12-01', revenueEstimate: 9 }, { symbol: 'BHP', date: '2026-12-01' }],
  getQuote: async (s) => (s === 'NOPE' ? null : { price: 10, change: 1, percent: 11.11 }),
  enrich: async () => new Map(),
});

stub('services/market-brief', { getAudUsd: async () => ({ rate: 0.5 }) });

const today = new Date().toISOString().slice(0, 10);
let twelve = {}; // symbol -> close; what Twelve Data answers
stub('services/twelvedata', { getDailyCloses: async (s) => (twelve[s] ? [{ date: today, close: twelve[s] }] : null) });
stub('services/financialdatasets', { getPrices: async (s) => { calls.push(['us-history', s]); return [{ date: today, close: 1 }]; } });

const router = require('../routes/market-watch').createMarketWatchRouter();

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

function server(userId) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = userId ? { userId } : {}; next(); });
  app.use('/api', router);
  return new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
}
async function req(s, method, url, body) {
  const { port } = s.address();
  return new Promise((resolve, reject) => {
    const r = http.request({ port, method, path: url, headers: { 'Content-Type': 'application/json' } }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
    });
    r.on('error', reject);
    if (body) r.write(JSON.stringify(body));
    r.end();
  });
}

(async () => {
  console.log('market-watch routes');
  const anon = await server(null);
  const u7 = await server(7);
  const u8 = await server(8);

  await test('rejects unauthenticated requests', async () => {
    assert.strictEqual((await req(anon, 'GET', '/api/v1/market-watch/watchlist')).status, 401);
    assert.strictEqual((await req(anon, 'GET', '/api/v1/market-watch/status')).status, 401);
  });

  await test('watchlist add/list/remove is scoped to the session user', async () => {
    calls.length = 0;
    assert.strictEqual((await req(u7, 'POST', '/api/v1/market-watch/watchlist', { symbol: 'aapl', name: 'Apple' })).status, 201);
    const mine = await req(u7, 'GET', '/api/v1/market-watch/watchlist');
    assert.deepStrictEqual(mine.body.items.map((i) => i.symbol), ['AAPL']);
    assert.strictEqual(mine.body.items[0].starred, true);
    assert.ok(!mine.body.suggestions.some((s) => s.symbol === 'AAPL'));
    const theirs = await req(u8, 'GET', '/api/v1/market-watch/watchlist');
    assert.deepStrictEqual(theirs.body.items, []);
    await req(u8, 'DELETE', '/api/v1/market-watch/watchlist/AAPL');
    assert.strictEqual((await req(u7, 'GET', '/api/v1/market-watch/watchlist')).body.items.length, 1, "user 8 cannot remove user 7's item");
    assert.ok(calls.every((c) => c[1] === 7 || c[1] === 8));
    assert.ok(calls.filter((c) => c[0] === 'remove').every((c) => c[1] === 8));
  });

  await test('validates symbols and enforces the limit', async () => {
    assert.strictEqual((await req(u7, 'POST', '/api/v1/market-watch/watchlist', { symbol: 'DROP TABLE' })).status, 400);
    assert.strictEqual((await req(u7, 'POST', '/api/v1/market-watch/watchlist', { symbol: 'MSFT' })).status, 201);
    assert.strictEqual((await req(u7, 'POST', '/api/v1/market-watch/watchlist', { symbol: 'TSLA' })).status, 409);
  });

  await test('holding returns the session user\'s position only', async () => {
    calls.length = 0;
    const a = await req(u7, 'GET', '/api/v1/market-watch/holding/BHP');
    assert.deepStrictEqual(a.body.position, { units: 10, value: 500, costBasis: 400, gain: 100, gainPercent: 25, accounts: 1 });
    const b = await req(u8, 'GET', '/api/v1/market-watch/holding/BHP');
    assert.strictEqual(b.body.position, null);
    const pos = calls.filter((c) => c[0] === 'position');
    assert.deepStrictEqual(pos.map((c) => c[1]), [7, 8]);
    assert.deepStrictEqual(pos[0][2], ['BHP', 'BHP.AX', 'ASX:BHP']);
  });

  await test('a coin opens the coin, not the fund with the same ticker', async () => {
    calls.length = 0;
    const btc = (await req(u7, 'GET', '/api/v1/market-watch/holding/CRYPTO%3ABTC')).body;
    assert.deepStrictEqual([btc.profile.name, btc.profile.currency, btc.quote.price], ['Bitcoin', 'AUD', 20]); // US$10 at 0.50
    assert.deepStrictEqual(calls.find((c) => c[0] === 'position').slice(1), [7, ['BTC', 'CRYPTO:BTC'], { crypto: true }]);
    assert.strictEqual((await req(u7, 'GET', '/api/v1/market-watch/holding/BTC')).body.profile.name, 'BTC Ltd');
    assert.deepStrictEqual((await req(u7, 'GET', '/api/v1/market-watch/holding/CRYPTO%3ABTC/history')).body.points, []);
    const other = (await req(u7, 'GET', '/api/v1/market-watch/holding/CRYPTO%3ADOGE')).body;
    assert.deepStrictEqual([other.quote, other.available], [null, false]);
    const found = (await req(u7, 'GET', '/api/v1/market-watch/search?q=bitcoin')).body.results;
    assert.deepStrictEqual(found, [{ symbol: 'CRYPTO:BTC', name: 'Bitcoin', type: 'Crypto' }]);
  });

  await test('history: Twelve Data first, then the US-only source, which is never asked about an ASX share', async () => {
    const closes = async (s) => (await req(u7, 'GET', `/api/v1/market-watch/holding/${s}/history`)).body.points.map((p) => p.close);
    calls.length = 0;
    twelve = { 'CSL.AX': 270, AAPL: 150 };
    assert.deepStrictEqual([await closes('CSL.AX'), await closes('AAPL')], [[270], [150]]);
    twelve = {};
    assert.deepStrictEqual([await closes('CSL.AX'), await closes('AAPL')], [[], [1]]);
    assert.deepStrictEqual(calls.filter((c) => c[0] === 'us-history'), [['us-history', 'AAPL']]);
  });

  await test('earnings marks the user\'s tickers first; day endpoint validates the date', async () => {
    const e = await req(u7, 'GET', '/api/v1/market-watch/earnings?start=2026-12-02');
    assert.strictEqual(e.body.start, '2026-11-30');
    assert.strictEqual(e.body.days.length, 14);
    assert.deepStrictEqual(e.body.days[1].items.map((i) => [i.symbol, i.mine]), [['BHP', true], ['ZZZ', false]]);
    assert.strictEqual((await req(u7, 'GET', '/api/v1/market-watch/earnings/day?date=2026-13-01')).status, 400);
  });

  await test('sectors return bars from quotes', async () => {
    const s = await req(u7, 'GET', '/api/v1/market-watch/sectors');
    assert.strictEqual(s.body.available, true);
    assert.strictEqual(s.body.sectors.length, 11);
    assert.ok(s.body.sectors.every((x) => x.barPct === 100));
  });

  for (const s of [anon, u7, u8]) s.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
