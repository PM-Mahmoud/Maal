'use strict';
// Twelve Data: off by default, ahead of the other sources when on, within its
// allowance, and never a price for the wrong company.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const td = require('../services/twelvedata');
const marketdata = require('../services/marketdata');
const investMarket = require('../services/invest-market');

const NAMES = ['TWELVE_DATA_API_KEY', 'TWELVE_DATA_ENABLED', 'TWELVE_DATA_PER_MINUTE', 'TWELVE_DATA_PER_DAY', 'FINNHUB_API_KEY'];
const realFetch = global.fetch;
const realError = console.error;
let asked;
let logged;

// The documented shapes: every number is a string.
const quote = (over = {}) => ({ symbol: 'AAPL', exchange: 'NASDAQ', mic_code: 'XNAS', currency: 'USD', close: '150.50000', previous_close: '149.00000', change: '1.50000', percent_change: '1.00671', high: '151.00000', low: '148.00000', ...over });
const ASX = { exchange: 'ASX', mic_code: 'XASX', currency: 'AUD' };
const fails = (code, message = '') => ({ code, message, status: 'error' });

/** Answers Twelve Data with `reply(params, path)`; Finnhub always says 10. */
function answer(reply) {
  global.fetch = async (url, opts) => {
    const u = new URL(url);
    if (u.hostname === 'finnhub.io') return { ok: true, status: 200, json: async () => ({ c: 10, d: 1, dp: 11, h: 11, l: 9, pc: 9 }) };
    assert.equal(u.hostname, 'api.twelvedata.com');
    asked.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), auth: opts.headers.Authorization, url: String(url) });
    return { ok: true, status: 200, json: async () => reply(Object.fromEntries(u.searchParams), u.pathname) };
  };
}

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T10:00:00Z') });
  asked = [];
  logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  for (const n of NAMES) delete process.env[n];
  process.env.TWELVE_DATA_API_KEY = 'secret-key';
  process.env.TWELVE_DATA_ENABLED = 'true';
  td.reset();
});
afterEach(() => { global.fetch = realFetch; console.error = realError; for (const n of NAMES) delete process.env[n]; });

test('a key alone changes nothing: pages wait for TWELVE_DATA_ENABLED', async () => {
  delete process.env.TWELVE_DATA_ENABLED;
  answer(() => quote());
  assert.equal(td.hasKey(), true);
  assert.equal(td.isEnabled(), false);
  assert.equal(await td.getQuote('AAPL'), null);
  assert.equal(await td.getDailyCloses('AAPL', '2026-12-01'), null);
  assert.equal(marketdata.hasMarketData(), false);
  assert.equal(asked.length, 0);
});

test('a US price becomes numbers, and the key travels in a header, not the address', async () => {
  answer(() => quote());
  assert.deepEqual(await td.getQuote('AAPL'), { symbol: 'AAPL', price: 150.5, change: 1.5, percent: 1.00671, high: 151, low: 148, prevClose: 149 });
  assert.deepEqual(asked[0].params, { symbol: 'AAPL', country: 'United States' });
  assert.equal(asked[0].auth, 'apikey secret-key');
  assert.ok(!asked[0].url.includes('secret-key'));
});

test('an ASX share is asked for on the ASX, and an answer for another company is dropped', async () => {
  answer((p) => (p.symbol === 'CSL' ? quote({ ...ASX, close: '270.10' }) : quote()));
  assert.equal((await td.getQuote('CSL.AX')).price, 270.1);
  assert.deepEqual(asked[0].params, { symbol: 'CSL', mic_code: 'XASX' });
  assert.equal(await td.getQuote('ALL.AX'), null, 'Allstate in US dollars is not Aristocrat');
  assert.equal(await td.getQuote('CSL'), null, 'an AUD answer is not the US listing');
  assert.equal(await td.getQuote('BINANCE:BTCUSDT'), null);
  assert.equal(await td.getQuote('BHP.L'), null);
});

test('a missing or zero price is no price', async () => {
  for (const close of ['0', '', null, undefined, 'NaN']) {
    td.reset();
    answer(() => quote({ close }));
    assert.equal(await td.getQuote('AAPL'), null, String(close));
  }
});

test('a listing outside the plan is left alone for an hour; other listings carry on', async (t) => {
  answer((p) => (p.symbol === 'WES' ? fails(403) : p.symbol === 'ZZZ' ? fails(404) : quote(ASX)));
  assert.equal(await td.getQuote('WES.AX'), null);
  assert.equal(await td.getQuote('ZZZ.AX'), null);
  assert.equal((await td.getQuote('CBA.AX')).price, 150.5);
  t.mock.timers.tick(59 * 60 * 1000);
  await td.getQuote('WES.AX');
  assert.equal(asked.filter((a) => a.params.symbol === 'WES').length, 1);
  t.mock.timers.tick(2 * 60 * 1000);
  await td.getQuote('WES.AX');
  assert.equal(asked.filter((a) => a.params.symbol === 'WES').length, 2);
  assert.deepEqual(logged, []);
});

test('quotes use half the minute, history the rest, and both return next minute', async (t) => {
  answer((p, path) => (path === '/quote' ? quote() : { meta: quote(), values: [{ datetime: '2026-12-29', close: '1' }], status: 'ok' }));
  for (const s of ['A', 'B', 'C', 'D', 'E', 'F']) await td.getQuote(s);
  assert.equal(asked.length, 4);
  for (const s of ['EWA', 'SPY', 'QQQ', 'VT', 'DIA']) await td.getDailyCloses(s, '2026-12-01');
  assert.equal(asked.length, 8);
  t.mock.timers.tick(60 * 1000);
  assert.equal((await td.getQuote('F')).price, 150.5);
});

test('the daily allowance stops calls until midnight UTC; 0 means no daily limit', async (t) => {
  process.env.TWELVE_DATA_PER_DAY = '1';
  answer(() => quote());
  await td.getQuote('A');
  assert.equal(await td.getQuote('B'), null);
  t.mock.timers.tick(14 * 60 * 60 * 1000);
  assert.ok(await td.getQuote('B'));
  process.env.TWELVE_DATA_PER_DAY = '0';
  assert.ok(await td.getQuote('C'));
});

test('a 429 rests for the minute, or for the day when the day is used up', async (t) => {
  answer(() => fails(429, 'You have run out of API credits for the current minute.'));
  await td.getQuote('A');
  await td.getQuote('B');
  assert.equal(asked.length, 1);
  t.mock.timers.tick(60 * 1000);
  answer(() => fails(429, 'You have run out of API credits for the day.'));
  await td.getQuote('A');
  t.mock.timers.tick(60 * 60 * 1000);
  await td.getQuote('A');
  assert.equal(asked.length, 2);
  t.mock.timers.tick(13 * 60 * 60 * 1000);
  answer(() => quote());
  assert.ok(await td.getQuote('A'));
});

test('one history call serves every range, and older dates get the full history', async () => {
  answer((p) => ({
    meta: quote(), status: 'ok',
    values: [...(p.start_date ? [] : [{ datetime: '2015-01-02', close: '5' }]), { datetime: '2026-06-01', close: '100.5' }, { datetime: '2026-12-28', close: '' }, { datetime: '2026-12-29', close: '110' }],
  }));
  assert.deepEqual(await td.getDailyCloses('SPY', '2026-12-01'), [{ date: '2026-12-29', close: 110 }]);
  assert.deepEqual(await td.getDailyCloses('SPY', '2026-01-01'), [{ date: '2026-06-01', close: 100.5 }, { date: '2026-12-29', close: 110 }]);
  assert.equal(asked.length, 1);
  assert.deepEqual([asked[0].params.order, asked[0].params.interval, asked[0].params.outputsize], ['asc', '1day', '5000']);
  assert.equal((await td.getDailyCloses('SPY', '2014-01-01'))[0].date, '2015-01-02');
  assert.equal(asked[1].params.start_date, undefined);
});

test('pages read Twelve Data first and fall back to Finnhub when it has nothing', async () => {
  process.env.FINNHUB_API_KEY = 'fh';
  answer((p, path) => {
    if (p.symbol !== 'NVDA' && p.symbol !== 'SPY') return fails(500, 'secret detail');
    return path === '/quote' ? quote() : { meta: quote(), values: [{ datetime: '2026-12-29', close: '680.5' }] };
  });
  assert.equal((await marketdata.getQuote('NVDA')).price, 150.5);
  assert.equal((await marketdata.getQuote('ORCL')).price, 10);
  assert.deepEqual(await investMarket.getDailyCloses('SPY', '2026-12-01'), [{ date: '2026-12-29', value: 680.5 }]);
  assert.ok(logged.length === 1 && !/secret/.test(logged[0]), logged[0]);
});

test('the check script says what the plan covers without printing the key', async (t) => {
  delete process.env.TWELVE_DATA_ENABLED;
  const lines = [];
  t.mock.method(console, 'log', (l) => lines.push(l));
  answer((p, path) => {
    if (p.mic_code) return fails(403);
    return path === '/quote' ? { ...quote(), datetime: '2026-12-29' } : { meta: quote(), values: [{ datetime: '2026-12-29', close: '680' }] };
  });
  await require('../scripts/check-twelvedata').main();
  assert.deepEqual(lines.map((l) => l.slice(0, 5).trim()), ['OK', 'OK', 'NO', 'NO']);
  assert.ok(!lines.join().includes('secret-key'));
  assert.notEqual(process.exitCode, 1);
});
