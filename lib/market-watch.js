'use strict';
// lib/market-watch.js — PURE helpers for the Market watch pages (redesign
// session 3, HEL-146–149). No I/O. Tested in test/market-watch.test.js.
//
//   asxStatus(now)            ASX open/closed in Sydney time (hours + holidays)
//   usStatus(now)             US share market open/closed in New York time
//   usHolidays(year)          NYSE and Nasdaq trading holidays
//   asxHolidays(year)         ASX national trading holidays as YYYY-MM-DD
//   sectorBars(rows)          diverging bar widths for Sectors at a glance
//   usdToAud(usd, audUsd)     convert a USD price with the AUD→USD rate
//   rangeStart(range, now)    first date of a chart range (1W … 1Y, YTD)
//   seriesChange(points)      change and % change across a close series
//   earningsWeek(...)         group an earnings calendar into a Mon–Sun week
//   reportingSeason(date)     ASX reporting season note (Feb / Aug)
//   positionSummary(rows)     the user's position from investments rows
//   COINS, coinSymbol(s), searchCoins(q)  crypto pages: 'CRYPTO:BTC'
//   normaliseTicker(t)        'asx:bhp.ax' → 'BHP'

const { canonical, sameCompany } = require('./listings');

const TZ = 'Australia/Sydney';
const US_TZ = 'America/New_York';
const DAY_MS = 86400000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const round2 = (n) => Math.round(n * 100) / 100;
const finite = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// ── Dates (UTC-noon date arithmetic avoids DST edges) ─────────────────────
function iso(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
}
function parseIso(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}
function addDays(s, n) {
  const d = parseIso(s);
  return d ? new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10) : null;
}
function dow(s) {
  const d = parseIso(s);
  return d ? d.getUTCDay() : null;
}

/** Sydney (or another zone's) wall-clock parts for an instant. */
function sydneyParts(now = new Date(), timeZone = TZ) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-AU', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, hour: Number(parts.hour), minute: Number(parts.minute), weekday: dow(date) };
}

// Anonymous Gregorian algorithm (Meeus/Jones/Butcher) → Easter Sunday ISO.
function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

/** Saturday or Sunday → the following Monday. */
function mondayIfWeekend(s) {
  const w = dow(s);
  return w === 6 ? addDays(s, 2) : w === 0 ? addDays(s, 1) : s;
}

/**
 * ASX national trading holidays for a year (YYYY-MM-DD, sorted). New Year's
 * Day and Australia Day move to Monday when they fall on a weekend; Anzac Day
 * has no substitute; Christmas and Boxing Day take the next free weekdays.
 */
function asxHolidays(year) {
  const easter = easterSunday(year);
  const days = new Set([
    mondayIfWeekend(iso(year, 1, 1)),
    mondayIfWeekend(iso(year, 1, 26)),
    addDays(easter, -2),
    addDays(easter, 1),
  ]);
  const anzac = iso(year, 4, 25);
  if (dow(anzac) !== 0 && dow(anzac) !== 6) days.add(anzac);
  // King's Birthday: second Monday in June.
  const june1 = iso(year, 6, 1);
  const firstMon = addDays(june1, (8 - dow(june1)) % 7);
  days.add(addDays(firstMon, 7));
  // Christmas + Boxing Day, each on the next weekday not already taken.
  let next = iso(year, 12, 25);
  for (let n = 0; n < 2; n++) {
    while (dow(next) === 0 || dow(next) === 6 || days.has(next)) next = addDays(next, 1);
    days.add(next);
    next = addDays(next, 1);
  }
  return [...days].sort();
}

/**
 * NYSE and Nasdaq trading holidays for a year (YYYY-MM-DD, sorted). A holiday
 * on Saturday is taken on Friday and one on Sunday on Monday, except New
 * Year's Day, which has no substitute when it falls on Saturday.
 */
function usHolidays(year) {
  const observed = (s) => (dow(s) === 6 ? addDays(s, -1) : mondayIfWeekend(s));
  // nth Monday (1) or Thursday (4) of a month.
  const nth = (month, weekday, n) => {
    const first = iso(year, month, 1);
    return addDays(first, ((weekday - dow(first) + 7) % 7) + (n - 1) * 7);
  };
  const lastMay = iso(year, 5, 31);
  const newYear = iso(year, 1, 1);
  return [
    ...(dow(newYear) === 6 ? [] : [mondayIfWeekend(newYear)]),
    nth(1, 1, 3), nth(2, 1, 3), addDays(easterSunday(year), -2), addDays(lastMay, -((dow(lastMay) + 6) % 7)),
    ...(year >= 2022 ? [observed(iso(year, 6, 19))] : []),
    observed(iso(year, 7, 4)), nth(9, 1, 1), nth(11, 4, 4), observed(iso(year, 12, 25)),
  ].sort();
}

const ASX_OPEN_MIN = 10 * 60;
const ASX_CLOSE_MIN = 16 * 60;

/**
 * ASX status at an instant: normal trading 10:00–16:00 Sydney time on
 * weekdays that are not ASX holidays. Early closes are not modelled.
 * → { exchange, open, label, date, reason }
 */
function asxStatus(now = new Date()) {
  return tradingStatus('ASX', sydneyParts(now), asxHolidays, ASX_OPEN_MIN, ASX_CLOSE_MIN);
}

/** The US share market the same way: 9:30am to 4pm New York time. Early closes are not modelled. */
function usStatus(now = new Date()) {
  return tradingStatus('US', sydneyParts(now, US_TZ), usHolidays, 9 * 60 + 30, 16 * 60);
}

function tradingStatus(exchange, p, holidays, openMin, closeMin) {
  const mins = p.hour * 60 + p.minute;
  let reason = null;
  if (p.weekday === 0 || p.weekday === 6) reason = 'weekend';
  else if (holidays(Number(p.date.slice(0, 4))).includes(p.date)) reason = 'holiday';
  else if (mins < openMin) reason = 'pre_open';
  else if (mins >= closeMin) reason = 'after_close';
  const open = reason === null;
  return { exchange, open, label: `${exchange} ${open ? 'open' : 'closed'}`, date: p.date, reason };
}

// ── Sectors ────────────────────────────────────────────────────────────────
/**
 * Diverging bars: each row's width is |change| as a % of the largest |change|
 * (0–100, 1dp). Rows without a number are kept at the end with barPct 0 and
 * direction 'none'. Sorted best to worst like the design.
 */
function sectorBars(rows) {
  const list = (Array.isArray(rows) ? rows : []).map((r) => ({ ...r, changePercent: finite(r && r.changePercent) }));
  const live = list.filter((r) => r.changePercent !== null);
  const max = live.reduce((m, r) => Math.max(m, Math.abs(r.changePercent)), 0);
  const withBars = list.map((r) => {
    if (r.changePercent === null) return { ...r, barPct: 0, direction: 'none' };
    const barPct = max > 0 ? Math.round((Math.abs(r.changePercent) / max) * 1000) / 10 : 0;
    const direction = r.changePercent > 0 ? 'up' : r.changePercent < 0 ? 'down' : 'flat';
    return { ...r, barPct, direction };
  });
  return withBars.sort((a, b) => {
    if (a.changePercent === null) return b.changePercent === null ? 0 : 1;
    if (b.changePercent === null) return -1;
    return b.changePercent - a.changePercent;
  });
}

// ── Money ──────────────────────────────────────────────────────────────────
/**
 * USD price → AUD using the AUD→USD rate (1 AUD = rate USD), so AUD = USD ÷ rate.
 * 2dp from $1 up, 4dp below. null when either input is unusable.
 */
function usdToAud(usd, audUsdRate) {
  const u = finite(usd);
  const r = finite(audUsdRate);
  if (u === null || r === null || r <= 0) return null;
  const v = u / r;
  return Math.abs(v) >= 1 ? round2(v) : Math.round(v * 10000) / 10000;
}

// ── Price history ──────────────────────────────────────────────────────────
const RANGES = ['1W', '1M', '3M', '6M', 'YTD', '1Y'];

/** First calendar date (YYYY-MM-DD) of a chart range ending on `today`. */
function rangeStart(range, today) {
  const t = parseIso(today);
  if (!t) return null;
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const d = t.getUTCDate();
  const monthsBack = (n) => {
    // Clamp to the last day of the target month (31 Mar − 1M → 28/29 Feb).
    const target = new Date(Date.UTC(y, m - n, 1, 12));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
    return iso(target.getUTCFullYear(), target.getUTCMonth() + 1, Math.min(d, last));
  };
  switch (range) {
    case '1W': return addDays(today, -7);
    case '1M': return monthsBack(1);
    case '3M': return monthsBack(3);
    case '6M': return monthsBack(6);
    case 'YTD': return iso(y, 1, 1);
    case '1Y': return monthsBack(12);
    default: return null;
  }
}

/** Change from the first to the last finite close → { change, changePercent }. */
function seriesChange(points) {
  const closes = (Array.isArray(points) ? points : [])
    .map((p) => finite(p && typeof p === 'object' ? p.close : p))
    .filter((v) => v !== null);
  if (closes.length < 2) return { change: null, changePercent: null };
  const first = closes[0];
  const last = closes[closes.length - 1];
  return {
    change: round2(last - first),
    changePercent: first !== 0 ? round2(((last - first) / first) * 100) : null,
  };
}

// ── Earnings ───────────────────────────────────────────────────────────────
/** Monday (YYYY-MM-DD) of the week containing `date`. */
function weekStart(date) {
  const w = dow(date);
  if (w === null) return null;
  return addDays(date, w === 0 ? -6 : 1 - w);
}

/**
 * Group earnings rows into `days` days (default 7, Mon–Sun) starting at `monday`. Within a
 * day: the user's tickers first (`mine`), then larger companies (revenue
 * estimate, descending), then ticker. Each day keeps `total` and the first
 * `perDay` items (default all).
 *   rows: [{ symbol, date, hour?, revenueEstimate?, epsEstimate? }]
 */
function earningsWeek(rows, monday, { mine = [], perDay = Infinity, days: span = 7 } = {}) {
  if (!parseIso(monday)) return [];
  // CSL.AX (CSL) is not CSL (Carlisle), so letters alone don't make it theirs.
  const own = new Set((mine || []).filter(Boolean).flatMap(sameCompany));
  const days = Array.from({ length: Math.max(1, Math.min(28, span)) }, (_, i) => addDays(monday, i));
  const byDay = new Map(days.map((d) => [d, []]));
  const seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.symbol || !byDay.has(r.date)) continue;
    const key = `${r.date}:${r.symbol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    byDay.get(r.date).push({
      symbol: String(r.symbol),
      hour: r.hour || null,
      revenueEstimate: finite(r.revenueEstimate),
      epsEstimate: finite(r.epsEstimate),
      mine: own.has(canonical(r.symbol)),
    });
  }
  return days.map((date) => {
    const items = byDay.get(date).sort((a, b) =>
      (Number(b.mine) - Number(a.mine))
      || ((b.revenueEstimate ?? -1) - (a.revenueEstimate ?? -1))
      || a.symbol.localeCompare(b.symbol));
    return { date, weekday: WEEKDAYS[dow(date)], total: items.length, items: items.slice(0, perDay) };
  });
}

/**
 * ASX reporting season: companies with a 31 December balance date report by
 * the end of February, 30 June balance dates by the end of August (ASX
 * Listing Rules 4.2A / 4.3A timing). Returns a note during those months.
 */
function reportingSeason(date) {
  const d = parseIso(date);
  if (!d) return null;
  const month = d.getUTCMonth() + 1;
  if (month === 2) return { month: 'February', label: 'ASX reporting season', body: 'Most ASX companies with a June year end release half-year results in February, and December year-end companies release full-year results.' };
  if (month === 8) return { month: 'August', label: 'ASX reporting season', body: 'Most ASX companies with a June year end release full-year results in August, and December year-end companies release half-year results.' };
  return null;
}

// ── Crypto ─────────────────────────────────────────────────────────────────
// Coins share tickers with listed funds (BTC and ETH are US trusts), so a coin
// is always written 'CRYPTO:BTC' in links and the watchlist. `pair` is the
// quote source's name for it and is not shown.
const COINS = [
  { symbol: 'BTC', name: 'Bitcoin', pair: 'BINANCE:BTCUSDT' },
  { symbol: 'ETH', name: 'Ethereum', pair: 'BINANCE:ETHUSDT' },
  { symbol: 'XRP', name: 'XRP', pair: 'BINANCE:XRPUSDT' },
  { symbol: 'SOL', name: 'Solana', pair: 'BINANCE:SOLUSDT' },
];

/** 'CRYPTO:BTC' → { symbol, name, pair }; pair is null for a coin with no price. null when not a coin. */
function coinSymbol(s) {
  const m = /^CRYPTO:(.+)$/.exec(String(s || '').toUpperCase());
  if (!m) return null;
  return COINS.find((c) => c.symbol === m[1]) || { symbol: m[1], name: m[1], pair: null };
}

/** Coins whose ticker or name starts with the query, shaped like search results. */
function searchCoins(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return [];
  return COINS.filter((c) => c.symbol.toLowerCase().startsWith(s) || c.name.toLowerCase().startsWith(s))
    .map((c) => ({ symbol: `CRYPTO:${c.symbol}`, name: c.name, type: 'Crypto' }));
}

// ── Holdings ───────────────────────────────────────────────────────────────
/** 'asx:bhp.ax' → 'BHP', ' aapl ' → 'AAPL', 'BINANCE:BTCUSDT' stays as the pair. */
function normaliseTicker(t) {
  let s = String(t || '').trim().toUpperCase();
  if (!s) return '';
  s = s.replace(/^(ASX|NYSE|NASDAQ|ARCA):/, '');
  s = s.replace(/\.(AX|ASX)$/, '');
  return s;
}

/**
 * Every way the tickers of one listing are stored in `investments`. An ASX page
 * also counts a bare ticker, which older holdings have. A US page leaves out
 * ASX rows unless both listings are the same company.
 */
function positionTickers(symbol) {
  const s = canonical(symbol);
  const forms = (x) => (x.endsWith('.AX') ? [x, `ASX:${x.slice(0, -3)}`] : [x]);
  const own = sameCompany(s).flatMap(forms);
  return s.endsWith('.AX') ? [...new Set([...own, s.slice(0, -3)])] : own;
}

/**
 * The user's position in one instrument from investments rows (value and
 * cost_basis are whole AUD stored as BIGINT strings) → null when no rows, else
 * { units, value, costBasis, gain, gainPercent, accounts }.
 */
function positionSummary(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return null;
  let units = 0;
  let value = 0;
  let cost = 0;
  let costKnown = true; // a gain needs the cost of every row, or it counts value with no cost against it
  for (const r of list) {
    units += finite(r.units) || 0;
    value += finite(r.value) || 0;
    const c = finite(r.cost_basis);
    if (c !== null && c > 0) cost += c; else costKnown = false;
  }
  const gain = costKnown ? round2(value - cost) : null;
  return {
    units: Math.round(units * 1e8) / 1e8,
    value: round2(value),
    costBasis: costKnown ? round2(cost) : null,
    gain,
    gainPercent: costKnown && cost > 0 ? round2(((value - cost) / cost) * 100) : null,
    accounts: list.length,
  };
}

/** Validate a user-supplied symbol: letters, digits, '.', '-', ':' up to 20 chars. */
function cleanSymbol(s) {
  const v = String(s || '').trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9.\-:]{0,19}$/.test(v) ? v : null;
}

module.exports = {
  TZ,
  RANGES,
  sydneyParts,
  easterSunday,
  asxHolidays,
  asxStatus,
  usHolidays,
  usStatus,
  sectorBars,
  usdToAud,
  rangeStart,
  seriesChange,
  weekStart,
  earningsWeek,
  reportingSeason,
  COINS,
  coinSymbol,
  searchCoins,
  normaliseTicker,
  positionTickers,
  positionSummary,
  cleanSymbol,
  addDays,
  parseIso,
};
