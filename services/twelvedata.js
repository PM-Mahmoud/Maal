'use strict';
// services/twelvedata.js — share prices and daily price history from Twelve
// Data (https://twelvedata.com/docs), for US and ASX listings.
//
// Two settings, so a key can be checked before any page uses it:
//   TWELVE_DATA_API_KEY   the key (scripts/check-twelvedata.js tests it)
//   TWELVE_DATA_ENABLED   'true' puts it ahead of Finnhub and Financial Datasets
// The free plan is for internal use only: members may see these prices only on
// a Venture plan or higher, and ASX prices also need its ASX add-on.
//
// TWELVE_DATA_PER_MINUTE (default 8) and TWELVE_DATA_PER_DAY (default 800, 0 for
// no daily limit) match the free plan. When an allowance runs out, or a call
// fails, callers get null and use their other source.

const { safeError } = require('../lib/safe-log');
const { marketOf } = require('../lib/listings');

const BASE = 'https://api.twelvedata.com';
const TIMEOUT_MS = 8000;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HISTORY_DAYS = 5 * 366;

const key = () => (process.env.TWELVE_DATA_API_KEY || '').trim();
const isEnabled = () => !!key() && (process.env.TWELVE_DATA_ENABLED || '').trim().toLowerCase() === 'true';
const setting = (name, fallback) => {
  const raw = (process.env[name] || '').trim();
  return /^\d+$/.test(raw) ? Number(raw) : fallback;
};

// ── Allowance ───────────────────────────────────────────────────────────────
// Quotes stop at half the minute's allowance, so the four market lines on
// Investments can still load while a long list of holdings is being priced.
const used = { minute: -1, minuteCount: 0, day: -1, dayCount: 0 };
let restUntil = 0;

function spend(kind) {
  const now = Date.now();
  if (now < restUntil) return false;
  const minute = Math.floor(now / MINUTE);
  const day = Math.floor(now / DAY); // the daily count starts again at midnight UTC
  if (used.minute !== minute) { used.minute = minute; used.minuteCount = 0; }
  if (used.day !== day) { used.day = day; used.dayCount = 0; }
  const perMinute = setting('TWELVE_DATA_PER_MINUTE', 8);
  const perDay = setting('TWELVE_DATA_PER_DAY', 800);
  const minuteLimit = kind === 'quote' ? Math.ceil(perMinute / 2) : perMinute;
  if (used.minuteCount >= minuteLimit) return false;
  if (perDay && used.dayCount >= perDay) return false;
  used.minuteCount += 1;
  used.dayCount += 1;
  return true;
}

/** After a 429: wait for the next minute, or for the next day when the day's credits are gone. */
function rest(message) {
  const span = /\bday\b|daily/i.test(message || '') ? DAY : MINUTE;
  restUntil = (Math.floor(Date.now() / span) + 1) * span;
}

// ── Requests ────────────────────────────────────────────────────────────────

/** 'CSL.AX' → CSL on the ASX, 'CSL' → CSL in the US. Other exchanges and coin pairs → null. */
function listing(symbol) {
  const s = String(symbol || '').trim().toUpperCase();
  const market = /^[A-Z0-9.-]+$/.test(s) ? marketOf(s) : null;
  if (market === 'ASX') return { symbol: s.replace(/\.AX$/, ''), where: { mic_code: 'XASX' }, currency: 'AUD', mic: 'XASX' };
  if (market === 'US') return { symbol: s, where: { country: 'United States' }, currency: 'USD', mic: null };
  return null;
}

/** The answer's body, or an Error carrying `code`. Twelve Data can send an error inside a 200. */
async function request(path, params) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
      signal: ctrl.signal,
      headers: { Authorization: `apikey ${key()}`, Accept: 'application/json' },
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body && body.status !== 'error') return body;
    const code = Number(body && body.code) || res.status;
    if (code === 429) rest(body && body.message);
    throw Object.assign(new Error(`Twelve Data ${code} on ${path}`), { code });
  } finally {
    clearTimeout(timer);
  }
}

const cache = new Map(); // key -> { exp, value: Promise }
function cached(k, ttlMs, fn) {
  const hit = cache.get(k);
  if (hit && Date.now() < hit.exp) return hit.value;
  cache.delete(k);
  const entry = { exp: Date.now() + ttlMs, value: null };
  entry.value = fn((ms) => { entry.exp = Date.now() + ms; });
  cache.set(k, entry);
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return entry.value;
}

/**
 * One listing's answer, or null. A listing the plan doesn't cover (403) or
 * doesn't know (404) isn't asked for again for an hour; any other failure can
 * be retried straight away. An answer for another exchange or currency is
 * dropped, because the same letters can be two companies.
 */
function ask(kind, symbol, ttlMs, load) {
  const l = isEnabled() ? listing(symbol) : null;
  if (!l) return Promise.resolve(null);
  return cached(`${kind}:${symbol}`, ttlMs, async (keepFor) => {
    if (!spend(kind.split(':')[0])) { keepFor(0); return null; }
    try {
      const { about, value } = await load(l);
      const right = about && about.currency === l.currency && (!l.mic || about.mic_code === l.mic);
      if (right && value) return value;
      keepFor(HOUR);
      return null;
    } catch (e) {
      const notCovered = e.code === 403 || e.code === 404;
      keepFor(notCovered ? HOUR : 0);
      if (!notCovered) console.error('[twelvedata] request failed:', safeError(e));
      return null;
    }
  });
}

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Latest price → { symbol, price, change, percent, high, low, prevClose } (same shape as Finnhub's), or null. */
function getQuote(symbol) {
  return ask('quote', symbol, MINUTE, async (l) => {
    const q = await request('/quote', { symbol: l.symbol, ...l.where });
    const price = num(q.close);
    return {
      about: q,
      value: price > 0 ? {
        symbol, price, change: num(q.change), percent: num(q.percent_change),
        high: num(q.high), low: num(q.low), prevClose: num(q.previous_close),
      } : null,
    };
  });
}

/**
 * Daily closes [{ date, close }] from `fromDate` (YYYY-MM-DD), oldest first, or
 * null. A call costs one credit however long the period is, so five years are
 * fetched and kept, and every chart range is cut from them.
 */
async function getDailyCloses(symbol, fromDate) {
  const fiveYears = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString().slice(0, 10);
  const longer = fromDate < fiveYears;
  const rows = await ask(longer ? 'history:max' : 'history', symbol, HOUR, async (l) => {
    const r = await request('/time_series', {
      symbol: l.symbol, ...l.where, interval: '1day', order: 'asc', outputsize: '5000',
      ...(longer ? {} : { start_date: fiveYears }),
    });
    const points = (Array.isArray(r.values) ? r.values : [])
      .map((v) => ({ date: String(v.datetime || '').slice(0, 10), close: num(v.close) }))
      .filter((p) => p.date && p.close > 0);
    return { about: r.meta, value: points.length ? points : null };
  });
  return rows && rows.filter((p) => p.date >= fromDate);
}

/** For tests: forget cached answers and the allowance counted so far. */
function reset() {
  cache.clear();
  Object.assign(used, { minute: -1, minuteCount: 0, day: -1, dayCount: 0 });
  restUntil = 0;
}

module.exports = { isEnabled, hasKey: () => !!key(), listing, request, getQuote, getDailyCloses, reset };
