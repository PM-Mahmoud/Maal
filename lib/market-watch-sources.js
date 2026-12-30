'use strict';
// lib/market-watch-sources.js — data fetching for the Market watch pages
// (redesign session 3, HEL-146–149). Thin wrappers over Finnhub endpoints that
// services/marketdata.js does not expose yet (company profile, basic metrics,
// symbol search, earnings calendar by date range), plus a small cache. Quotes,
// news, AUD/USD and price history reuse the existing services.
//
// Every call degrades to null / [] without FINNHUB_API_KEY or on failure, so
// the pages render honest empty states. Never logs the key or user data.
// Coordinator note: these could move into services/marketdata.js later.

const marketdata = require('../services/marketdata');
const { safeError } = require('./safe-log');
const { asxListing, searchAsx, mixMarkets } = require('./listings');

const BASE = 'https://finnhub.io/api/v1';
const key = () => (process.env.FINNHUB_API_KEY || '').trim();

const cache = new Map(); // key -> { exp, value: Promise }
const MAX_CACHE = 2000;
function cached(k, ttlMs, fn) {
  const hit = cache.get(k);
  if (hit && Date.now() < hit.exp) return hit.value;
  if (cache.size > MAX_CACHE) {
    const now = Date.now();
    for (const [ck, v] of cache) if (v.exp < now) cache.delete(ck);
    if (cache.size > MAX_CACHE) cache.clear();
  }
  const value = Promise.resolve().then(fn).catch((e) => { cache.delete(k); throw e; });
  cache.set(k, { exp: Date.now() + ttlMs, value });
  return value;
}

async function finnhub(path) {
  if (!key()) return null;
  const sep = path.includes('?') ? '&' : '?';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${BASE}${path}${sep}token=${encodeURIComponent(key())}`, {
      signal: ctrl.signal, headers: { Accept: 'application/json' },
    });
    if (res.status === 403) return null; // the plan doesn't cover this listing
    if (!res.ok) throw new Error(`Finnhub ${res.status} on ${path.split('?')[0]}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const quiet = (label) => (e) => { console.error(`[market-watch] ${label} failed:`, safeError(e)); return null; };

// Company profile → { name, exchange, industry, country, currency, marketCap (millions), weburl, ipo } | null
function getProfile(symbol) {
  return cached(`profile:${symbol}`, 24 * 3600 * 1000, async () => {
    const p = await finnhub(`/stock/profile2?symbol=${encodeURIComponent(symbol)}`);
    if (!p || !p.name) return directoryProfile(symbol);
    return {
      name: p.name, exchange: p.exchange || null, industry: p.finnhubIndustry || null,
      country: p.country || null, currency: p.currency || null, marketCap: Number.isFinite(p.marketCapitalization) ? p.marketCapitalization : null,
      weburl: p.weburl || null, ipo: p.ipo || null,
    };
  }).catch(quiet('profile')).then((p) => p || directoryProfile(symbol));
}

/** What HelloMaal knows about an ASX listing the data plan doesn't cover. */
function directoryProfile(symbol) {
  const l = asxListing(symbol);
  return l && { name: l.name, exchange: 'ASX', industry: l.sector, country: null, currency: 'AUD', marketCap: null, weburl: null, ipo: null };
}

// Basic metrics → { high52, low52, peTTM, dividendYield, beta } | null
function getMetrics(symbol) {
  return cached(`metric:${symbol}`, 6 * 3600 * 1000, async () => {
    const r = await finnhub(`/stock/metric?symbol=${encodeURIComponent(symbol)}&metric=all`);
    const m = r && r.metric;
    if (!m) return null;
    const n = (v) => (Number.isFinite(v) ? v : null);
    return {
      high52: n(m['52WeekHigh']), low52: n(m['52WeekLow']), peTTM: n(m.peTTM ?? m.peBasicExclExtraTTM),
      dividendYield: n(m.currentDividendYieldTTM ?? m.dividendYieldIndicatedAnnual), beta: n(m.beta),
    };
  }).catch(quiet('metrics'));
}

// Symbol search → [{ symbol, name, type }] (stocks and ETFs only), ASX and US listings taking turns
function search(q) {
  const query = String(q || '').trim().slice(0, 60);
  if (!query) return Promise.resolve([]);
  const known = searchAsx(query).map((l) => ({ symbol: l.symbol, name: l.name, type: l.kind === 'etf' ? 'ETF' : 'Stock' }));
  return cached(`search:${query.toLowerCase()}`, 3600 * 1000, async () => {
    const r = await finnhub(`/search?q=${encodeURIComponent(query)}`);
    const rows = r && Array.isArray(r.result) ? r.result : [];
    return mixMarkets([...known, ...rows
      .filter((x) => x && x.symbol && /common stock|etp|etf|adr/i.test(x.type || ''))
      .map((x) => ({ symbol: x.symbol, name: x.description || x.symbol, type: /etp|etf/i.test(x.type) ? 'ETF' : 'Stock' }))], query);
  }).catch(() => known);
}

// Earnings calendar for a date range → [{ symbol, date, hour, epsEstimate, revenueEstimate }]
function getEarningsCalendar(from, to) {
  return cached(`earncal:${from}:${to}`, 6 * 3600 * 1000, async () => {
    const r = await finnhub(`/calendar/earnings?from=${from}&to=${to}`);
    const rows = r && Array.isArray(r.earningsCalendar) ? r.earningsCalendar : [];
    return rows.filter((e) => e && e.symbol && e.date).map((e) => ({
      symbol: e.symbol, date: e.date, hour: e.hour || null,
      epsEstimate: e.epsEstimate ?? null, revenueEstimate: e.revenueEstimate ?? null,
    }));
  }).catch(() => []);
}

async function getQuote(symbol) {
  try { return await marketdata.getQuote(symbol); } catch (e) { return null; }
}

/**
 * Name for up to `limit` symbols (sequential, cached a day). Logos are not
 * passed on: screens load them from HelloMaal's /api/v1/logos (HEL-320), so
 * the browser never calls Finnhub's or anyone else's image host.
 */
async function enrich(symbols, limit = 20) {
  const out = new Map();
  for (const s of symbols.slice(0, limit)) {
    const p = await getProfile(s);
    if (p) out.set(s, { name: p.name });
  }
  return out;
}

module.exports = {
  hasKey: () => !!key(),
  cached,
  getProfile,
  getMetrics,
  search,
  getEarningsCalendar,
  getQuote,
  enrich,
};
