'use strict';
// lib/invest-returns.js — pure maths for the Invest pages (redesign session 3).
// No I/O. Every money figure is AUD dollars (floating point, rounded to cents
// at the edges); percentages are rounded to 2 decimal places.
// Tests: test/invest-returns.test.js.

const { asxStatus, usStatus } = require('./market-watch');

const RANGES = Object.freeze(['1W', '1M', '3M', '6M', 'YTD', '1Y', 'ALL']);

const round2 = (n) => Math.round(n * 100) / 100;
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/** First date (inclusive, YYYY-MM-DD) of a chart range ending on `today` (YYYY-MM-DD). */
function rangeStartDate(range, today) {
  const t = new Date(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(t.getTime())) throw new Error('Invalid date');
  const d = new Date(t);
  switch (range) {
    case '1W': d.setUTCDate(d.getUTCDate() - 7); break;
    case '1M': d.setUTCMonth(d.getUTCMonth() - 1); break;
    case '3M': d.setUTCMonth(d.getUTCMonth() - 3); break;
    case '6M': d.setUTCMonth(d.getUTCMonth() - 6); break;
    case 'YTD': return `${t.getUTCFullYear()}-01-01`;
    case '1Y': d.setUTCFullYear(d.getUTCFullYear() - 1); break;
    case 'ALL': return '2000-01-01'; // before any snapshot, so every one is in it
    default: throw new Error(`Unknown range ${range}`);
  }
  // setUTCMonth on the 31st can roll forward (31 Mar - 1M = 3 Mar); clamp to month end.
  if (range !== '1W' && d.getUTCDate() !== t.getUTCDate()) d.setUTCDate(0);
  return isoDate(d);
}

/** Days to request from the snapshot store for a range (inclusive, small buffer). */
function rangeDays(range, today) {
  const start = new Date(`${rangeStartDate(range, today)}T00:00:00Z`);
  const end = new Date(`${String(today).slice(0, 10)}T00:00:00Z`);
  return Math.round((end - start) / 86400000) + 1;
}

/** Points with date >= the range start. Points are [{ date, value }] oldest first. */
function sliceSeries(points, range, today) {
  const start = rangeStartDate(range, today);
  return (points || []).filter((p) => String(p.date).slice(0, 10) >= start);
}

/** Change from first to last point: { amount, pct } (pct null when the start is not positive). */
function seriesChange(points) {
  const list = (points || []).filter((p) => num(p.value) !== null);
  if (list.length < 2) return { amount: 0, pct: null };
  const first = Number(list[0].value);
  const last = Number(list[list.length - 1].value);
  return { amount: round2(last - first), pct: first > 0 ? round2(((last - first) / first) * 100) : null };
}

/**
 * Rebase a value series to cumulative % change from its first positive value,
 * for the compare-vs-benchmarks chart. Points before that first value are dropped.
 */
function rebaseSeries(points) {
  const list = (points || []).filter((p) => num(p.value) !== null);
  const i = list.findIndex((p) => Number(p.value) > 0);
  if (i < 0) return [];
  const base = Number(list[i].value);
  return list.slice(i).map((p) => ({ date: String(p.date).slice(0, 10), pct: round2(((Number(p.value) - base) / base) * 100) }));
}

/**
 * Growth of a portfolio without the money that went in or out of it:
 * { amount, pct, holdings_changed, points: [{ date, pct }] }.
 * points: [{ date, value }] totals, oldest first.
 * holdingsByDate: { date: { key: value } }, the value of each holding that day.
 * Between two days only holdings recorded on both are compared, so adding or
 * removing one is not a gain or a loss; the daily returns are then chained.
 * Days with no per-holding record fall back to the change in the total. A
 * change to the units of a holding still counts, because it is not recorded.
 */
function portfolioGrowth(points, holdingsByDate = {}) {
  const run = growthRun(points, holdingsByDate);
  return { ...run, points: run.points.map(({ date, pct }) => ({ date, pct })) };
}

/** portfolioGrowth(), with each point's running gain in dollars. */
function growthRun(points, holdingsByDate = {}) {
  const list = (points || []).filter((p) => num(p.value) !== null)
    .map((p) => ({ date: String(p.date).slice(0, 10), value: Number(p.value) }));
  const start = list.findIndex((p) => p.value > 0);
  if (start < 0) return { amount: 0, pct: null, holdings_changed: false, points: [] };
  const detail = (p) => holdingsByDate[p.date] || (p.value === 0 ? {} : null);
  const out = [{ date: list[start].date, value: list[start].value, pct: 0, gain: 0 }];
  let amount = 0;
  let factor = 1;
  let changed = false;
  for (let i = start + 1; i < list.length; i++) {
    const a = detail(list[i - 1]);
    const b = detail(list[i]);
    let base = list[i - 1].value;
    let gain = list[i].value - base;
    if (a && b) {
      const kept = Object.keys(a).filter((k) => k in b);
      if (kept.length !== Object.keys(a).length || kept.length !== Object.keys(b).length) changed = true;
      base = kept.reduce((s, k) => s + a[k], 0);
      gain = kept.reduce((s, k) => s + b[k] - a[k], 0);
    }
    amount += gain;
    if (base > 0) factor *= 1 + gain / base;
    out.push({ date: list[i].date, value: list[i].value, pct: round2((factor - 1) * 100), gain: amount });
  }
  return { amount: round2(amount), pct: list.length - start > 1 ? round2((factor - 1) * 100) : null, holdings_changed: changed, points: out };
}

/**
 * What the balance grew from: { base, value, amount, growth, pct, missing }.
 * base and value are [{ date, value }] lines whose gap is the growth.
 *
 * range ALL: base is money paid in, the cost price of the units held. Only
 * holdings with a cost price are in either line; `missing` counts the others.
 * On a day with a per-holding record a holding counts if it was recorded, so
 * both lines always hold the same holdings. Without any records (an older
 * account) the total is used, but only when every holding has a cost price;
 * a holding then counts from its purchase date.
 * Shorter ranges: base is the first balance plus holdings added or removed
 * since, so the gap is the growth of portfolioGrowth() and `missing` is 0.
 *
 * holdings: [{ key, value, cost, purchase_date }]; key as in holdingsByDate.
 * Null when there is nothing to compare.
 */
function paidIn(points, holdingsByDate, holdings, range) {
  if (range !== 'ALL') {
    const run = growthRun(points, holdingsByDate);
    if (run.points.length < 2) return null;
    const value = run.points.map((p) => ({ date: p.date, value: p.value }));
    const base = run.points.map((p) => ({ date: p.date, value: round2(p.value - p.gain) }));
    return { base, value, amount: base[base.length - 1].value, growth: run.amount, pct: run.pct, missing: 0 };
  }
  const list = (points || []).filter((p) => num(p.value) !== null)
    .map((p) => ({ date: String(p.date).slice(0, 10), value: Number(p.value) }));
  const priced = (h) => (num(h.cost) || 0) > 0;
  // Holdings in one linked account share a record, so one without a cost price leaves out the account.
  const unpriced = new Set((holdings || []).filter((h) => !priced(h) && h.key).map((h) => h.key));
  const known = (holdings || []).filter((h) => priced(h) && !unpriced.has(h.key));
  const missing = (holdings || []).length - known.length;
  if (!known.length) return null;
  const total = (hs, field) => round2(hs.reduce((a, h) => a + (num(h[field]) || 0), 0));
  const detailed = Object.keys(holdingsByDate || {}).length > 0;
  const last = list.length ? list[list.length - 1].date : null;
  const base = [];
  const value = [];
  for (const p of list) {
    if (p.date === last) {
      base.push({ date: p.date, value: total(known, 'cost') });
      value.push({ date: p.date, value: total(known, 'value') });
      continue;
    }
    const day = (holdingsByDate || {})[p.date];
    if (detailed ? !day : missing > 0) continue;
    const held = detailed
      ? known.filter((h) => h.key in day)
      : known.filter((h) => !h.purchase_date || String(h.purchase_date).slice(0, 10) <= p.date);
    if (!held.length) continue;
    base.push({ date: p.date, value: total(held, 'cost') });
    // Rows that share an account's record share one key: count its value once.
    value.push({ date: p.date, value: detailed ? round2([...new Set(held.map((h) => h.key))].reduce((a, k) => a + day[k], 0)) : p.value });
  }
  const amount = total(known, 'cost');
  const { amount: growth, pct } = holdingReturn(total(known, 'value'), amount);
  return { base, value, amount, growth, pct, missing };
}

/** Unrealised return on a holding since purchase: { amount, pct } (both null without a cost basis). */
function holdingReturn(value, costBasis) {
  const v = num(value);
  const c = num(costBasis);
  if (v === null || c === null || c <= 0) return { amount: null, pct: null };
  return { amount: round2(v - c), pct: round2(((v - c) / c) * 100) };
}

/** Average cost per unit (null without units or cost). */
function averageCost(costBasis, units) {
  const c = num(costBasis);
  const u = num(units);
  if (c === null || u === null || u <= 0 || c <= 0) return null;
  return Math.round((c / u) * 10000) / 10000;
}

/**
 * Today's dollar move on a holding worth `value` now, given the day's % change.
 * value_now = value_prev * (1 + p/100) → move = value_now - value_prev.
 */
function dayChangeAmount(value, percent) {
  const v = num(value);
  const p = num(percent);
  if (v === null || p === null || p <= -100) return null;
  return round2(v - v / (1 + p / 100));
}

/**
 * Split `items` ([{ key, value }]) into percentages that sum to exactly 100.0
 * at one decimal place (largest-remainder method). Non-positive values get 0.
 */
function allocationPercents(items) {
  const list = (items || []).map((it) => ({ ...it, value: Math.max(0, num(it.value) || 0) }));
  const total = list.reduce((a, it) => a + it.value, 0);
  if (total <= 0) return list.map((it) => ({ ...it, pct: 0 }));
  const raw = list.map((it) => (it.value / total) * 1000); // tenths of a percent
  const floors = raw.map(Math.floor);
  let remaining = 1000 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, rem: r - floors[i] }))
    .sort((a, b) => b.rem - a.rem || list[b.i].value - list[a.i].value || a.i - b.i);
  for (const { i } of order) {
    if (remaining <= 0) break;
    floors[i] += 1;
    remaining -= 1;
  }
  return list.map((it, i) => ({ ...it, pct: floors[i] / 10 }));
}

const ASSET_CLASSES = Object.freeze({
  stock: 'Shares',
  etf: 'ETFs',
  managed_fund: 'Managed funds',
  crypto: 'Crypto',
  other: 'Other',
});

/** Asset class key for an investments row kind. */
function assetClass(kind) {
  const k = String(kind || '').toLowerCase();
  if (k === 'shares' || k === 'share' || k === 'equity') return 'stock';
  return Object.prototype.hasOwnProperty.call(ASSET_CLASSES, k) ? k : 'other';
}

/**
 * Allocation by asset class: [{ key, label, value, pct, cost, return_pct }],
 * largest first, percentages summing to 100.
 */
function allocationByClass(holdings) {
  const groups = new Map();
  for (const h of holdings || []) {
    const key = assetClass(h.kind);
    const g = groups.get(key) || { key, label: ASSET_CLASSES[key], value: 0, cost: 0, costKnown: true };
    const v = num(h.value) || 0;
    g.value += v;
    const c = num(h.cost_basis);
    if (c && c > 0) g.cost += c; else g.costKnown = false;
    groups.set(key, g);
  }
  const rows = allocationPercents([...groups.values()].filter((g) => g.value > 0));
  return rows
    .map((g) => ({
      key: g.key, label: g.label, value: round2(g.value), pct: g.pct,
      return_pct: g.costKnown ? holdingReturn(g.value, g.cost).pct : null,
    }))
    .sort((a, b) => b.value - a.value);
}

/** Holdings with a day move, biggest absolute move first. */
function topMovers(holdings, n = 5) {
  return (holdings || [])
    .filter((h) => num(h.day_change_pct) !== null)
    .sort((a, b) => Math.abs(b.day_change_pct) - Math.abs(a.day_change_pct) || (num(b.value) || 0) - (num(a.value) || 0))
    .slice(0, n);
}

/** ASX trading status at instant `now`: the Market watch rule, which knows the public holidays. */
function asxMarketStatus(now) {
  const { exchange, open, label } = asxStatus(now);
  return { exchange, open, label };
}

/** The same for the US share market. */
function usMarketStatus(now) {
  const { exchange, open, label } = usStatus(now);
  return { exchange, open, label };
}

/**
 * Live value estimate for one holding: units × latest price when a quote in
 * the holding's currency exists, otherwise the stored value.
 */
function liveValue(holding, quote) {
  const units = num(holding.units);
  const price = quote ? num(quote.price) : null;
  if (units !== null && units > 0 && price !== null && price > 0 && quote.currency === (holding.currency || 'AUD')) {
    return { value: round2(units * price), live: true };
  }
  return { value: round2(num(holding.value) || 0), live: false };
}

module.exports = {
  RANGES, ASSET_CLASSES,
  rangeStartDate, rangeDays, sliceSeries, seriesChange, rebaseSeries, portfolioGrowth, paidIn,
  holdingReturn, averageCost, dayChangeAmount,
  allocationPercents, assetClass, allocationByClass, topMovers,
  asxMarketStatus, usMarketStatus, liveValue,
};
