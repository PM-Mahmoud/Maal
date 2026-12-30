'use strict';
// routes/market-watch.js — JSON API for the Market watch pages (redesign
// session 3, HEL-146–149). Mounted at /api in server.js BEFORE routes/api.js
// so the generic /v1/:table handler never sees these paths. Every per-user
// query filters by req.session.userId in the SQL itself (db/market-watch.js).
//
//   GET    /v1/market-watch/status                 ASX and US market open/closed
//   GET    /v1/market-watch/sectors                GICS sectors (US sector ETF proxies)
//   GET    /v1/market-watch/crypto                 BTC/ETH/SOL in AUD
//   GET    /v1/market-watch/search?q=              share, ETF and coin search
//   GET    /v1/market-watch/watchlist              starred items + suggestions
//   POST   /v1/market-watch/watchlist              { symbol, name? }
//   DELETE /v1/market-watch/watchlist/:symbol
//   GET    /v1/market-watch/earnings?start=        fortnight earnings calendar
//   GET    /v1/market-watch/earnings/day?date=     one day's full list
//   GET    /v1/market-watch/holding/:symbol        security detail + position
//   GET    /v1/market-watch/holding/:symbol/history?range=1M
//
// Market recap and Markets at a glance reuse /api/v1/briefs/market-brief.

const express = require('express');
const { safeError } = require('../lib/safe-log');
const mw = require('../lib/market-watch');
const sources = require('../lib/market-watch-sources');
const { canonical, marketOf, sameCompany } = require('../lib/listings');

// US-listed SPDR sector ETFs, one per GICS sector (S&P 500 sectors). The free
// data tier cannot quote ASX sector indices; labelled as proxies in the UI.
const SECTORS = [
  { code: '10', name: 'Energy', symbol: 'XLE' },
  { code: '15', name: 'Materials', symbol: 'XLB' },
  { code: '20', name: 'Industrials', symbol: 'XLI' },
  { code: '25', name: 'Consumer Disc.', symbol: 'XLY' },
  { code: '30', name: 'Consumer Staples', symbol: 'XLP' },
  { code: '35', name: 'Health Care', symbol: 'XLV' },
  { code: '40', name: 'Financials', symbol: 'XLF' },
  { code: '45', name: 'Technology', symbol: 'XLK' },
  { code: '50', name: 'Communications', symbol: 'XLC' },
  { code: '55', name: 'Utilities', symbol: 'XLU' },
  { code: '60', name: 'Real Estate', symbol: 'XLRE' },
];

const { COINS } = mw;

// Suggested watchlist names from both markets. An ASX one shows only once the
// data plan prices it, so BHP's New York listing stands in until then.
const SUGGESTIONS = [
  { symbol: 'BHP.AX', name: 'BHP Group', insteadOf: 'BHP' },
  { symbol: 'CBA.AX', name: 'Commonwealth Bank of Australia' },
  { symbol: 'BHP', name: 'BHP Group' },
  { symbol: 'NVDA', name: 'NVIDIA' },
  { symbol: 'AAPL', name: 'Apple' },
  { symbol: 'MSFT', name: 'Microsoft' },
  { symbol: 'TSLA', name: 'Tesla' },
];

const MAX_WEEK_ITEMS = 2; // logos per calendar day
const MAX_DAY_ITEMS = 100;

function db() { return require('../db/market-watch'); }

/** AUD to USD reference rate (USD per A$1), cached an hour; null when unavailable. */
async function audUsdRate() {
  const { getAudUsd } = require('../services/market-brief');
  const fx = await sources.cached('mw:audusd', 60 * 60 * 1000, () => getAudUsd()).catch(() => null);
  return fx ? fx.rate : null;
}

/** A coin's quote in AUD, or null when there is no price or exchange rate. */
async function coinQuote(coin) {
  if (!coin.pair) return null;
  const [q, rate] = await Promise.all([sources.getQuote(coin.pair), audUsdRate()]);
  const aud = (v) => mw.usdToAud(v, rate);
  if (!q || aud(q.price) === null) return null;
  return { price: aud(q.price), change: aud(q.change), percent: q.percent, high: aud(q.high), low: aud(q.low), prevClose: aud(q.prevClose) };
}

async function quoteRow(symbol, name, starred) {
  const coin = mw.coinSymbol(symbol);
  if (coin) {
    const q = await coinQuote(coin);
    return {
      symbol, name: coin.name, exchange: null, currency: 'AUD',
      price: q ? q.price : null, change: q ? q.change : null, changePercent: q ? q.percent : null, starred,
    };
  }
  const [q, p] = await Promise.all([sources.getQuote(symbol), sources.getProfile(symbol)]);
  return {
    symbol,
    name: (p && p.name) || name || symbol,
    exchange: (p && p.exchange) || null,
    currency: (p && p.currency) || (marketOf(symbol) === 'ASX' ? 'AUD' : 'USD'),
    price: q ? q.price : null,
    change: q ? q.change : null,
    changePercent: q ? q.percent : null,
    starred,
  };
}

function createMarketWatchRouter() {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/market-watch', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });

  router.get('/v1/market-watch/status', (_req, res) => {
    res.json({ ...mw.asxStatus(new Date()), timezone: mw.TZ, us: mw.usStatus(new Date()) });
  });

  router.get('/v1/market-watch/sectors', async (_req, res) => {
    try {
      const rows = await sources.cached('mw:sectors', 5 * 60 * 1000, async () => {
        const out = [];
        for (const s of SECTORS) {
          const q = await sources.getQuote(s.symbol);
          out.push({ ...s, changePercent: q ? q.percent : null });
        }
        return out;
      });
      const sectors = mw.sectorBars(rows);
      res.json({ available: sectors.some((s) => s.changePercent !== null), source: 'US-listed sector ETF proxies (S&P 500 sectors)', sectors });
    } catch (e) {
      console.error('[market-watch] sectors failed:', safeError(e));
      res.json({ available: false, sectors: mw.sectorBars(SECTORS) });
    }
  });

  router.get('/v1/market-watch/crypto', async (_req, res) => {
    try {
      const [rate, ...quotes] = await Promise.all([audUsdRate(), ...COINS.map((c) => sources.getQuote(c.pair))]);
      const coins = COINS.map((c, i) => ({
        symbol: c.symbol,
        name: c.name,
        priceAud: quotes[i] ? mw.usdToAud(quotes[i].price, rate) : null,
        changePercent: quotes[i] ? quotes[i].percent : null,
      }));
      res.json({ available: coins.some((c) => c.priceAud !== null), audUsd: rate, coins });
    } catch (e) {
      console.error('[market-watch] crypto failed:', safeError(e));
      res.json({ available: false, coins: COINS.map(({ symbol, name }) => ({ symbol, name, priceAud: null, changePercent: null })) });
    }
  });

  router.get('/v1/market-watch/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 1) return res.json({ results: [] });
    res.json({ results: [...mw.searchCoins(q), ...await sources.search(q)] });
  });

  router.get('/v1/market-watch/watchlist', async (req, res) => {
    try {
      const saved = await db().listWatchlist(req.session.userId);
      const starred = new Set(saved.map((r) => r.symbol));
      const items = await Promise.all(saved.map((r) => quoteRow(r.symbol, r.name, true)));
      const rows = await Promise.all(
        SUGGESTIONS.filter((s) => !starred.has(s.symbol)).map((s) => quoteRow(s.symbol, s.name, false))
      );
      const priced = rows.filter((r) => marketOf(r.symbol) !== 'ASX' || r.price !== null);
      const replaced = SUGGESTIONS.filter((s) => s.insteadOf && priced.some((r) => r.symbol === s.symbol)).map((s) => s.insteadOf);
      const suggestions = priced.filter((r) => !replaced.includes(r.symbol));
      res.json({ items, suggestions });
    } catch (e) {
      console.error('[market-watch] watchlist failed:', safeError(e));
      res.status(500).json({ error: 'Could not load your watchlist.' });
    }
  });

  router.post('/v1/market-watch/watchlist', async (req, res) => {
    const body = (req.body && req.body.data) || req.body || {};
    const symbol = mw.cleanSymbol(body.symbol);
    if (!symbol) return res.status(400).json({ error: 'Enter a valid ticker.' });
    const name = body.name ? String(body.name).trim().slice(0, 120) : null;
    try {
      const ok = await db().addToWatchlist(req.session.userId, symbol, name);
      if (!ok) return res.status(409).json({ error: `Your watchlist can hold up to ${db().WATCHLIST_LIMIT} items.` });
      res.status(201).json({ ok: true, symbol });
    } catch (e) {
      console.error('[market-watch] watchlist add failed:', safeError(e));
      res.status(500).json({ error: 'Could not update your watchlist.' });
    }
  });

  router.delete('/v1/market-watch/watchlist/:symbol', async (req, res) => {
    const symbol = mw.cleanSymbol(req.params.symbol);
    if (!symbol) return res.status(400).json({ error: 'Enter a valid ticker.' });
    try {
      await db().removeFromWatchlist(req.session.userId, symbol);
      res.json({ ok: true, symbol });
    } catch (e) {
      console.error('[market-watch] watchlist remove failed:', safeError(e));
      res.status(500).json({ error: 'Could not update your watchlist.' });
    }
  });

  async function myTickers(userId) {
    const [held, saved] = await Promise.all([
      db().listHeldTickers(userId).catch(() => []),
      db().listWatchlist(userId).catch(() => []),
    ]);
    return [...held, ...saved.map((r) => r.symbol)];
  }

  router.get('/v1/market-watch/earnings', async (req, res) => {
    try {
      const today = mw.sydneyParts(new Date()).date;
      const start = mw.weekStart(mw.parseIso(String(req.query.start || '')) ? String(req.query.start) : today);
      const end = mw.addDays(start, 13);
      const [rows, mine] = await Promise.all([sources.getEarningsCalendar(start, end), myTickers(req.session.userId)]);
      const days = mw.earningsWeek(rows, start, { mine, perDay: MAX_WEEK_ITEMS, days: 14 });
      const names = await sources.enrich([...new Set(days.flatMap((d) => d.items.map((i) => i.symbol)))], 28);
      for (const d of days) {
        d.items = d.items.map((i) => ({ ...i, name: names.get(i.symbol)?.name || null }));
      }
      res.json({ start, end, today, available: sources.hasKey(), days, season: mw.reportingSeason(today) || mw.reportingSeason(end) });
    } catch (e) {
      console.error('[market-watch] earnings failed:', safeError(e));
      res.status(500).json({ error: 'Could not load upcoming earnings.' });
    }
  });

  router.get('/v1/market-watch/earnings/day', async (req, res) => {
    const date = String(req.query.date || '');
    if (!mw.parseIso(date)) return res.status(400).json({ error: 'Choose a valid date.' });
    try {
      const [rows, mine] = await Promise.all([sources.getEarningsCalendar(date, date), myTickers(req.session.userId)]);
      const [day] = mw.earningsWeek(rows, date, { mine, perDay: MAX_DAY_ITEMS, days: 1 });
      const names = await sources.enrich(day.items.map((i) => i.symbol), 20);
      res.json({
        date,
        total: day.total,
        items: day.items.map((i) => ({ ...i, name: names.get(i.symbol)?.name || null })),
      });
    } catch (e) {
      console.error('[market-watch] earnings day failed:', safeError(e));
      res.status(500).json({ error: 'Could not load earnings for that day.' });
    }
  });

  router.get('/v1/market-watch/holding/:symbol', async (req, res) => {
    const typed = mw.cleanSymbol(req.params.symbol);
    if (!typed) return res.status(400).json({ error: 'Enter a valid ticker.' });
    const symbol = canonical(typed);
    const userId = req.session.userId;
    const coin = mw.coinSymbol(symbol);
    if (coin) {
      try {
        const [quote, positionRows, saved] = await Promise.all([
          coinQuote(coin),
          db().listPositionRows(userId, [coin.symbol, symbol], { crypto: true }).catch(() => []),
          db().listWatchlist(userId).catch(() => []),
        ]);
        return res.json({
          symbol,
          available: !!quote,
          profile: { name: coin.name, exchange: null, industry: null, country: null, currency: 'AUD', marketCap: null, weburl: null, ipo: null },
          quote,
          metrics: null,
          news: [],
          position: mw.positionSummary(positionRows),
          watchlisted: saved.some((r) => r.symbol === symbol),
        });
      } catch (e) {
        console.error('[market-watch] coin failed:', safeError(e));
        return res.status(500).json({ error: 'Could not load this holding.' });
      }
    }
    try {
      const newsLoad = marketOf(symbol) === 'ASX'
        ? require('../services/market-news').getAsxCompanyNews(symbol)
        : require('../services/marketdata').getCompanyNews(symbol, 7);
      const [profile, quote, metrics, news, positionRows, saved] = await Promise.all([
        sources.getProfile(symbol),
        sources.getQuote(symbol),
        sources.getMetrics(symbol),
        newsLoad.catch(() => []),
        // A full pair such as BINANCE:BTCUSDT can't be mistaken for a fund, so its coin rows count.
        db().listPositionRows(userId, mw.positionTickers(symbol), { crypto: symbol.includes(':') ? null : false, asx: marketOf(symbol) === 'ASX' && sameCompany(symbol).length === 1 }).catch(() => []),
        db().listWatchlist(userId).catch(() => []),
      ]);
      res.json({
        symbol: typed,
        available: !!(profile || quote),
        profile,
        quote,
        metrics,
        news: (news || []).slice(0, 6).map(({ headline, source, url, datetime }) => ({ headline, source, url, datetime })),
        position: mw.positionSummary(positionRows),
        watchlisted: saved.some((r) => canonical(r.symbol) === symbol),
      });
    } catch (e) {
      console.error('[market-watch] holding failed:', safeError(e));
      res.status(500).json({ error: 'Could not load this holding.' });
    }
  });

  router.get('/v1/market-watch/holding/:symbol/history', async (req, res) => {
    const typed = mw.cleanSymbol(req.params.symbol);
    const symbol = typed && canonical(typed);
    const range = mw.RANGES.includes(req.query.range) ? req.query.range : '1M';
    if (!symbol) return res.status(400).json({ error: 'Enter a valid ticker.' });
    // No coin price history yet: say so rather than chart the fund with the same ticker.
    if (mw.coinSymbol(symbol)) return res.json({ symbol, range, points: [], change: null, changePercent: null });
    try {
      const today = mw.sydneyParts(new Date()).date;
      const from = mw.rangeStart(range, today);
      const first = await require('../services/twelvedata').getDailyCloses(symbol, from);
      if (first && first.length) return res.json({ symbol, range, from, points: first, ...mw.seriesChange(first) });
      // The other price history source is US only, and its CSL is not the ASX's CSL.
      if (marketOf(symbol) === 'ASX') return res.json({ symbol, range, points: [], change: null, changePercent: null });
      const all = await sources.cached(`mw:hist:${symbol}:${today}`, 6 * 3600 * 1000, () =>
        require('../services/financialdatasets').getPrices(symbol, { days: 380 }));
      const points = (all || []).filter((p) => p.date && p.date >= from).map(({ date, close }) => ({ date, close }));
      res.json({ symbol, range, from, points, ...mw.seriesChange(points) });
    } catch (e) {
      console.error('[market-watch] history failed:', safeError(e));
      res.json({ symbol, range, points: [], change: null, changePercent: null });
    }
  });

  return router;
}

module.exports = createMarketWatchRouter();
module.exports.createMarketWatchRouter = createMarketWatchRouter;
module.exports.SECTORS = SECTORS;
module.exports.COINS = COINS;
