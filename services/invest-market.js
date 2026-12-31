'use strict';
// services/invest-market.js — market data for the Invest pages (redesign
// session 3): per-holding quotes and key metrics, symbol search and benchmark
// price history. Uses the same provider and key as services/marketdata.js
// (FINNHUB_API_KEY, read from env only). Twelve Data, when switched on, comes
// first for quotes and price history. Every call degrades to empty results
// without a key or when the provider plan does not cover an endpoint.

const marketdata = require('./marketdata');
const twelvedata = require('./twelvedata');
const { listingCurrency, searchFallbackSymbols, normaliseSymbol } = require('../lib/invest-holdings');
const { marketOf, searchAsx, mixMarkets } = require('../lib/listings');
const { usdToAud } = require('../lib/market-watch');

const BASE = 'https://finnhub.io/api/v1';
const cache = new Map();

function apiKey() {
  return (process.env.FINNHUB_API_KEY || '').trim();
}

function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.exp) return hit.value;
  const p = Promise.resolve().then(fn).catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { exp: Date.now() + ttlMs, value: p });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return p;
}

async function get(path) {
  if (!apiKey()) return null;
  const sep = path.includes('?') ? '&' : '?';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${BASE}${path}${sep}token=${encodeURIComponent(apiKey())}`, {
      signal: ctrl.signal, headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null; // plan does not cover it, or rate limited
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Crypto tickers without an exchange prefix are not quoted (they collide with stock tickers). */
function quotable(symbol, kind) {
  return !!symbol && (kind !== 'crypto' || symbol.includes(':'));
}

/** US dollars per A$1 (daily reference rate), cached an hour; null when unavailable. */
function audUsdRate() {
  const { getAudUsd } = require('./market-brief');
  return cached('audusd', 60 * 60 * 1000, async () => {
    const fx = await getAudUsd().catch(() => null);
    // A failure is kept for a minute, so a slow source isn't asked again by every request.
    if (!fx) cache.get('audusd').exp = Date.now() + 60 * 1000;
    return fx ? fx.rate : null;
  });
}

/** { SYMBOL: { price, percent, change, currency, price_aud } } for the given holdings. */
async function getQuotesFor(items) {
  const out = {};
  if (!marketdata.hasMarketData()) return out;
  const wanted = [...new Map((items || []).filter((i) => quotable(i.symbol, i.kind)).map((i) => [i.symbol, i])).keys()].slice(0, 40);
  const rate = wanted.some((s) => listingCurrency(s) === 'USD') ? await audUsdRate() : null;
  for (const sym of wanted) {
    try {
      const q = await marketdata.getQuote(sym);
      if (!q) continue;
      const currency = listingCurrency(sym);
      const priceAud = currency === 'AUD' ? q.price : usdToAud(q.price, rate);
      out[sym] = { price: q.price, percent: q.percent, change: q.change, currency, price_aud: priceAud };
    } catch (_) { /* skip one */ }
  }
  return out;
}

/** Key metrics for pro view: { SYMBOL: { avg_volume, market_cap, pe, week52_change_pct } }. */
async function getMetricsFor(items) {
  const out = {};
  if (!apiKey()) return out;
  const wanted = [...new Set((items || []).filter((i) => quotable(i.symbol, i.kind)).map((i) => i.symbol))].slice(0, 40);
  for (const sym of wanted) {
    try {
      const m = await cached(`metric:${sym}`, 6 * 60 * 60 * 1000, () => get(`/stock/metric?symbol=${encodeURIComponent(sym)}&metric=all`));
      const x = m && m.metric;
      if (!x) continue;
      const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
      out[sym] = {
        // Provider units: volume in millions of shares, market cap in millions.
        avg_volume: n(x['10DayAverageTradingVolume']) === null ? null : Math.round(n(x['10DayAverageTradingVolume']) * 1e6),
        market_cap: n(x.marketCapitalization) === null ? null : Math.round(n(x.marketCapitalization) * 1e6),
        pe: n(x.peTTM ?? x.peBasicExclExtraTTM),
        week52_change_pct: n(x['52WeekPriceReturnDaily']),
        currency: listingCurrency(sym),
      };
    } catch (_) { /* skip one */ }
  }
  return out;
}

/** Ticker search: provider results when configured, else the offline list. */
async function searchSymbols(query) {
  const q = String(query || '').trim().slice(0, 40);
  if (!q) return [];
  if (apiKey()) {
    try {
      const r = await cached(`search:${q.toLowerCase()}`, 24 * 60 * 60 * 1000, () => get(`/search?q=${encodeURIComponent(q)}`));
      const rows = r && Array.isArray(r.result) ? r.result : [];
      const mapped = rows
        .map((x) => ({
          symbol: normaliseSymbol(x.symbol),
          name: x.description || x.symbol,
          kind: /ETF|ETP/i.test(x.type || '') ? 'etf' : /Common Stock|ADR|REIT/i.test(x.type || '') ? 'stock' : 'other',
          exchange: marketOf(x.symbol) || '',
        }))
        .filter((x) => x.symbol);
      // The provider's search lists no coins, only funds that share a ticker with one.
      const coins = searchFallbackSymbols(q).filter((x) => x.kind === 'crypto');
      const known = searchAsx(q).map((l) => ({ symbol: l.symbol, name: l.name, kind: l.kind, exchange: 'ASX' }));
      const listings = mixMarkets([...known, ...mapped], q, 10);
      if (listings.length || coins.length) return [...coins, ...listings].slice(0, 10);
    } catch (_) { /* fall back */ }
  }
  return searchFallbackSymbols(q);
}

// Benchmarks: ETF proxies the provider can price (index levels are not
// available on the free plan). Labels name the market each ETF tracks.
const BENCHMARKS = Object.freeze([
  { key: 'au', label: 'Australian shares', symbol: 'EWA', tracks: 'MSCI Australia (ETF proxy)' },
  { key: 'sp500', label: 'S&P 500', symbol: 'SPY', tracks: 'S&P 500 (ETF proxy)' },
  { key: 'nasdaq', label: 'Nasdaq 100', symbol: 'QQQ', tracks: 'Nasdaq 100 (ETF proxy)' },
  { key: 'global', label: 'Global shares', symbol: 'VT', tracks: 'FTSE Global All Cap (ETF proxy)' },
]);

/** Daily closes [{ date, value }] for a symbol since `fromDate` (YYYY-MM-DD); [] when unavailable. */
async function getDailyCloses(symbol, fromDate) {
  const first = await twelvedata.getDailyCloses(symbol, fromDate);
  if (first && first.length) return first.map(({ date, close }) => ({ date, value: close }));
  if (!apiKey()) return [];
  const from = Math.floor(new Date(`${fromDate}T00:00:00Z`).getTime() / 1000);
  const to = Math.floor(Date.now() / 1000);
  try {
    const r = await cached(`candle:${symbol}:${fromDate}`, 60 * 60 * 1000,
      () => get(`/stock/candle?symbol=${encodeURIComponent(symbol)}&resolution=D&from=${from}&to=${to}`));
    if (!r || r.s !== 'ok' || !Array.isArray(r.c) || !Array.isArray(r.t)) return [];
    return r.t.map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), value: Number(r.c[i]) }))
      .filter((p) => Number.isFinite(p.value));
  } catch (_) {
    return [];
  }
}

module.exports = { getQuotesFor, getMetricsFor, searchSymbols, getDailyCloses, BENCHMARKS, quotable };
