'use strict';
// Both share markets, ASX and US: which listing a symbol means, mixed search
// results, market hours, news for each market, and US holdings valued in AUD.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const L = require('../lib/listings');
const mw = require('../lib/market-watch');
const H = require('../lib/invest-holdings');
const grounding = require('../services/grounding');
const marketNews = require('../services/market-news');

const realFetch = global.fetch;
const realSearch = grounding.searchNews;
afterEach(() => { global.fetch = realFetch; grounding.searchNews = realSearch; marketNews._clearForTests(); delete process.env.FINNHUB_API_KEY; });

test('a symbol says which market it is on', () => {
  assert.deepEqual(['CBA.AX', 'asx:cba', 'AAPL', 'NASDAQ:AAPL', 'BRK.B', 'BHP.L', 'CRYPTO:BTC', ''].map(L.marketOf),
    ['ASX', 'ASX', 'US', 'US', 'US', null, null, null]);
  assert.equal(L.canonical('asx:bhp.ax'), 'BHP.AX');
  const symbols = L.ASX_LISTINGS.map((l) => l.symbol);
  assert.equal(new Set(symbols).size, symbols.length, 'no ticker twice');
  assert.ok(symbols.every((s) => /^[A-Z0-9]{3,4}\.AX$/.test(s)));
});

test('search lists both markets, with neither crowding the other out', () => {
  const us = ['BHPA', 'BHPB', 'BHPC', 'BHPD', 'BHPE', 'BHPF', 'BHPG', 'BHP'].map((symbol) => ({ symbol }));
  const out = L.mixMarkets([...L.searchAsx('bhp'), { symbol: 'BHP.AX' }, { symbol: 'BHP.L' }, ...us], 'bhp', 4).map((r) => r.symbol);
  assert.deepEqual(out, ['BHP.AX', 'BHP', 'BHPA', 'BHPB']);
  assert.equal(L.mixMarkets([...L.searchAsx('app'), { symbol: 'APP' }], 'app')[0].symbol, 'APP');
  assert.deepEqual(L.searchAsx('commonwealth').map((l) => l.symbol), ['CBA.AX']);
  assert.deepEqual(H.searchFallbackSymbols('apple').map((r) => r.symbol), ['AAPL']);
  assert.equal(H.searchFallbackSymbols('wisetech')[0].symbol, 'WTC.AX');
});

test('the same letters on two markets are two companies unless dual listed', () => {
  assert.deepEqual(mw.positionTickers('CSL'), ['CSL']);
  assert.deepEqual(mw.positionTickers('CSL.AX'), ['CSL.AX', 'ASX:CSL', 'CSL']);
  assert.deepEqual(mw.positionTickers('BHP'), ['BHP', 'BHP.AX', 'ASX:BHP']);
  const [day] = mw.earningsWeek([{ symbol: 'CSL', date: '2026-12-01' }, { symbol: 'RIO', date: '2026-12-01' }], '2026-12-01', { mine: ['CSL.AX', 'RIO.AX'], days: 1 });
  assert.deepEqual(day.items.map((i) => [i.symbol, i.mine]), [['RIO', true], ['CSL', false]]);
});

test('a ticker in a question is only priced when it is clear which company it is', () => {
  const m = (t, q) => L.marketMeant(t, q);
  assert.deepEqual([
    m('CSL', 'How is CSL going?'), m('ALL', 'Is Allstate (ALL) fairly valued?'), m('ALL', 'Tell me if ALL drops below US$190'), m('CSL', 'How is NYSE:CSL going?'),
    m('CBA', 'Is Commonwealth Bank (CBA) expensive?'), m('WOW', 'How is WOW doing on the ASX?'), m('BHP', 'How is BHP going?'), m('BHP', 'How is ASX:BHP going?'), m('AAPL', 'How is AAPL going on the ASX?'),
  ], [null, null, 'US', 'US', 'ASX', 'ASX', 'US', 'ASX', 'US']);
  assert.equal(m('CSL(', 'CSL('), 'US', 'odd characters are not a pattern');
});

test('US market hours and holidays match the NYSE calendar', () => {
  // https://www.nyse.com/trade/hours-calendars
  assert.deepEqual(mw.usHolidays(2027), ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
  assert.equal(mw.usHolidays(2028)[0], '2028-01-17', 'New Year on a Saturday has no substitute');
  const at = (t) => mw.usStatus(new Date(t));
  assert.deepEqual([at('2026-12-30T14:29:00Z').reason, at('2026-12-30T14:30:00Z').label, at('2026-12-30T21:00:00Z').label], ['pre_open', 'US open', 'US closed']);
  assert.equal(at('2026-07-15T13:30:00Z').open, true, 'New York summer time');
  assert.equal(at('2026-12-25T16:00:00Z').reason, 'holiday');
});

test('a US holding is valued in AUD only when it was picked as a US listing', () => {
  const row = (o) => ({ id: 1, manual_symbol: o.manual_exchange ? o.ticker : null, kind: 'stock', units: '10', value: '1000', cost_basis: '900', currency: 'AUD', source: 'manual', ...o });
  const usd = { price: 65, percent: 2, currency: 'USD', price_aud: 100.5 };
  const one = (r, symbol) => H.buildHoldings([row(r)], { quotes: { [symbol]: usd }, live: true })[0];
  const apple = one({ ticker: 'AAPL', manual_exchange: 'US' }, 'AAPL');
  assert.deepEqual([apple.value, apple.price, apple.live, apple.day_change_pct], [1005, 100.5, true, 2]);
  // Picked as Apple, then the ticker was changed on Accounts: the US tag was for Apple.
  const changed = one({ ticker: 'CSL', manual_symbol: 'AAPL', manual_exchange: 'US' }, 'CSL');
  assert.deepEqual([changed.value, changed.live, changed.day_change_pct], [1000, false, null]);
  const typed = one({ ticker: 'AAPL' }, 'AAPL');
  assert.deepEqual([typed.value, typed.live, typed.day_change_pct], [1000, false, 2]);
  // 'BHP' typed by hand may be the ASX share, which is half a US one.
  const bhp = one({ ticker: 'BHP' }, 'BHP');
  assert.deepEqual([bhp.value, bhp.live, bhp.day_change_pct], [1000, false, null]);
  const noRate = H.buildHoldings([row({ ticker: 'AAPL', manual_exchange: 'US' })], { quotes: { AAPL: { ...usd, price_aud: null } }, live: true })[0];
  assert.deepEqual([noRate.value, noRate.live], [1000, false]);
});

test('ASX quotes stop after the plan refuses them, and US ones carry on', async () => {
  process.env.FINNHUB_API_KEY = 'test';
  const asked = [];
  global.fetch = async (url) => {
    asked.push(new URL(url).searchParams.get('symbol'));
    return /\.AX/.test(url) ? { ok: false, status: 403 } : { ok: true, json: async () => ({ c: 10, d: 1, dp: 11, h: 1, l: 1, pc: 9 }) };
  };
  const { getQuotes } = require('../services/marketdata');
  assert.deepEqual((await getQuotes(['CBA.AX', 'WES.AX', 'MSFT'])).map((q) => q.symbol), ['MSFT']);
  assert.deepEqual(asked, ['CBA.AX', 'MSFT']);
});

test('headlines come from both markets, recent stories only', async () => {
  const now = new Date().toISOString();
  grounding.searchNews = async (q) => [
    { title: /ASX/.test(q) ? 'ASX rises' : 'Wall Street falls', url: 'https://example.com', source: 'x', datePublished: now },
    { title: 'Old story', url: 'https://example.com/old', source: 'x', datePublished: '2024-01-01' },
    { title: 'No date', url: 'https://example.com/none', source: 'x', datePublished: null },
  ];
  const h = await marketNews.getHeadlines();
  assert.deepEqual(marketNews.takeTurns(h).map((n) => [n.market, n.title]), [['AU', 'ASX rises'], ['US', 'Wall Street falls']]);
});

test('company news for an ASX listing names the company', async () => {
  const now = new Date().toISOString();
  const story = (title) => ({ title, url: `https://example.com/${title}`, source: 'x', datePublished: now });
  grounding.searchNews = async () => [story('Woolworths lifts sales'), story('Coles opens stores'), story('Shares in ASX:WOW rise')];
  assert.deepEqual((await marketNews.getAsxCompanyNews('WOW.AX')).map((n) => n.headline), ['Woolworths lifts sales', 'Shares in ASX:WOW rise']);
  assert.deepEqual(await marketNews.getAsxCompanyNews('ZZZ.AX'), []);
  const says = (symbol, title) => marketNews.mentions(L.asxListing(symbol), { title });
  assert.deepEqual([says('GPT.AX', 'OpenAI launches GPT-6'), says('XYZ.AX', 'Senators Block tax bill'), says('SEK.AX', 'Miners seek approval'), says('STO.AX', 'Santos beat Palmeiras')], [false, false, false, false]);
  assert.deepEqual([says('STO.AX', 'Santos leads the ASX higher'), says('GPT.AX', 'GPT Group lifts ASX property shares')], [true, true]);
});

test('a failed exchange rate is asked for once, not per holding', async () => {
  process.env.FINNHUB_API_KEY = 'test';
  let fx = 0;
  global.fetch = async (url) => {
    if (/frankfurter/.test(url)) { fx++; throw new Error('down'); }
    return { ok: true, status: 200, json: async () => ({ c: 10, d: 1, dp: 11, h: 1, l: 1, pc: 9 }) };
  };
  const { getQuotesFor } = require('../services/invest-market');
  const items = ['AAA', 'BBB', 'CCC', 'DDD'].map((symbol) => ({ symbol, kind: 'stock' }));
  const q = await getQuotesFor(items);
  await getQuotesFor(items);
  assert.equal(q.AAA.price_aud, null);
  assert.equal(fx, 2, 'one try at each of the two addresses');
});
