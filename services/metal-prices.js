'use strict';
// services/metal-prices.js — today's gold and silver prices for the Zakat
// calculator, in AUD per gram of pure metal.
//
// Source: a free public spot-price API (no key) that quotes per troy ounce in
// AUD. If the AUD quote fails we take the USD quote and convert it with the
// European Central Bank reference rate (the same FX source as the market
// brief). Every figure is sanity-checked, cached for 30 minutes and returned
// with its timestamp. On any failure we return null for that metal and the
// page asks the member to type the price in: we never fall back to a
// hard-coded "current" price. The provider is not named in the interface.

const { safeError } = require('../lib/safe-log');

const SPOT_BASE = 'https://api.gold-api.com/price';
const FX_ENDPOINTS = ['https://api.frankfurter.dev/v1', 'https://api.frankfurter.app'];
const GRAMS_PER_TROY_OUNCE = 31.1034768;
const TTL_MS = 30 * 60 * 1000;
// Plausible AUD per troy ounce, to reject a broken or mis-scaled quote.
const BOUNDS = { XAU: [800, 40000], XAG: [8, 1500] };

let cache = null; // { exp, value: Promise }

async function fetchJson(fetchImpl, url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function validQuote(j, symbol, currency) {
  if (!j || String(j.symbol).toUpperCase() !== symbol || String(j.currency).toUpperCase() !== currency) return null;
  const price = Number(j.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const at = j.updatedAt && !Number.isNaN(Date.parse(j.updatedAt)) ? new Date(j.updatedAt).toISOString() : null;
  return { price, at };
}

async function usdToAud(fetchImpl) {
  for (const base of FX_ENDPOINTS) {
    try {
      const j = await fetchJson(fetchImpl, `${base}/latest?from=USD&to=AUD`);
      const rate = Number(j && j.rates && j.rates.AUD);
      if (Number.isFinite(rate) && rate > 0.8 && rate < 3) return rate;
    } catch (_) { /* try the next endpoint */ }
  }
  return null;
}

async function quoteAudPerOunce(fetchImpl, symbol) {
  try {
    const q = validQuote(await fetchJson(fetchImpl, `${SPOT_BASE}/${symbol}/AUD`), symbol, 'AUD');
    if (q) return q;
  } catch (e) {
    console.error(`[metal-prices] ${symbol} AUD quote failed:`, safeError(e));
  }
  try {
    const q = validQuote(await fetchJson(fetchImpl, `${SPOT_BASE}/${symbol}`), symbol, 'USD');
    const rate = q ? await usdToAud(fetchImpl) : null;
    if (q && rate) return { price: q.price * rate, at: q.at };
  } catch (e) {
    console.error(`[metal-prices] ${symbol} USD quote failed:`, safeError(e));
  }
  return null;
}

function perGram(q, symbol) {
  if (!q) return null;
  const [lo, hi] = BOUNDS[symbol];
  if (q.price < lo || q.price > hi) return null;
  return { perGram: Math.round((q.price / GRAMS_PER_TROY_OUNCE) * 1000) / 1000, asOf: q.at };
}

/**
 * @returns {Promise<{ gold: {perGram:number, asOf:string|null}|null, silver: {...}|null, fetchedAt: string }>}
 */
async function getMetalPrices({ fetchImpl = fetch, now = Date.now(), fresh = false } = {}) {
  if (!fresh && cache && now < cache.exp) return cache.value;
  const value = (async () => {
    const [xau, xag] = await Promise.all([quoteAudPerOunce(fetchImpl, 'XAU'), quoteAudPerOunce(fetchImpl, 'XAG')]);
    return { gold: perGram(xau, 'XAU'), silver: perGram(xag, 'XAG'), fetchedAt: new Date(now).toISOString() };
  })();
  cache = { exp: now + TTL_MS, value };
  const result = await value;
  // Do not keep a failed lookup for the full half hour.
  if (!result.gold || !result.silver) cache = { exp: now + 2 * 60 * 1000, value };
  return result;
}

function _resetCache() { cache = null; }

module.exports = { getMetalPrices, GRAMS_PER_TROY_OUNCE, _resetCache };
