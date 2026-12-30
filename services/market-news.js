'use strict';
// services/market-news.js — share market headlines for both markets HelloMaal
// covers, and company news for ASX listings (the market data plan only has US
// company news). Web news comes from services/grounding.js; nothing about a
// member is sent, only a market or a company name. Results are shared by every
// member and cached. Empty without a key, never throws.

const grounding = require('./grounding');
const { asxListing, shortName } = require('../lib/listings');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
/** The news search can return old stories, so only dated, recent ones count as news. */
const recent = (days) => (n) => { const t = Date.parse(n.datePublished || ''); return Number.isFinite(t) && Date.now() - t <= days * DAY; };
const cache = new Map();
function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.exp) return hit.value;
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  const value = Promise.resolve().then(fn).catch(() => { cache.delete(key); return []; });
  cache.set(key, { exp: Date.now() + ttlMs, value });
  return value;
}

const QUERIES = {
  AU: 'ASX 200 share market today Australian dollar',
  US: 'Wall Street stocks today S&P 500 Nasdaq Dow Jones',
};

/** → { AU: [...], US: [...] }, each row { title, snippet, url, source, datePublished, market }. */
async function getHeadlines() {
  const [AU, US] = await Promise.all(Object.entries(QUERIES).map(([market, q]) =>
    cached(`headlines:${market}`, HOUR, async () => (await grounding.searchNews(q, 8)).filter((n) => n.title && recent(4)(n)).slice(0, 5).map((n) => ({ ...n, market })))));
  return { AU, US };
}

/** Both lists taking turns, so a cut-off list still has both markets. */
function takeTurns({ AU = [], US = [] }) {
  const out = [];
  for (let i = 0; i < Math.max(AU.length, US.length); i++) out.push(...[AU[i], US[i]].filter(Boolean));
  return out;
}

// Names that are also everyday words, other companies or abbreviations: these
// count only in a story that mentions the ASX.
const COMMON_NAMES = new Set(['GPT', 'CAR', 'XYZ', 'SEK', 'STO', 'ORG', 'BPT', 'VEA', 'ALQ', 'APA', 'AMP', 'ASX', 'CGF', 'EDV', 'RGN', 'ARF', 'BOE', 'ORI']);

/** The story has to name the company: its ticker, or its name without "Group" and the like. */
function mentions(listing, { title, snippet }) {
  const ticker = listing.symbol.replace(/\.AX$/, '');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = `${title || ''} ${snippet || ''}`;
  if (new RegExp(`\\b(ASX:\\s?${esc(ticker)}|${esc(ticker)}\\.AX)\\b`, 'i').test(text)) return true;
  const common = COMMON_NAMES.has(ticker);
  const named = new RegExp(`\\b${esc(common ? listing.name : shortName(listing.name))}\\b`).test(text);
  return named && (!common || (ticker !== 'ASX' && /\bASX\b/.test(text)));
}

/** News for a listing in the ASX directory → [{ headline, source, url, datetime }]. */
async function getAsxCompanyNews(symbol) {
  const l = asxListing(symbol);
  if (!l) return [];
  return cached(`company:${l.symbol}`, 6 * HOUR, async () =>
    (await grounding.searchNews(`${l.name} (ASX:${l.symbol.replace(/\.AX$/, '')}) shares news`, 8))
      .filter((n) => n.title && n.url && recent(14)(n) && mentions(l, n))
      .map((n) => ({ headline: n.title, source: n.source, url: n.url, datetime: n.datePublished })));
}

module.exports = { recent, getHeadlines, takeTurns, mentions, getAsxCompanyNews, _clearForTests: () => cache.clear() };
