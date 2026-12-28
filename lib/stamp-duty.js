'use strict';
// lib/stamp-duty.js — transfer (stamp) duty ESTIMATE for the Forecast "Buy a
// home" event. Pure and deterministic. Rates live in shared/au-constants.json
// under forecast.stampDuty (needsHumanReview): general duty on a home bought to
// live in, plus first home buyer relief for an established home, or for a new one
// where a state treats it differently (firstHomeNew). Surcharges,
// rounding to each $100 and eligibility rules beyond "first home buyer" are
// not modelled, so the page always calls this an estimate and links the
// state's own calculator.

const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];

/** Duty from a bracket table: base + rate on the amount over `from`, or a flat rate on the whole value. */
function fromBrackets(value, brackets) {
  let row = null;
  for (const b of brackets) if (value > b.from || (b.from === 0 && value >= 0)) row = b;
  if (!row) return 0;
  return row.flatOnTotal ? value * row.rate : row.base + (value - row.from) * row.rate;
}

/** Full (no first home relief) duty on a home bought to live in. */
function generalDuty(state, value, table) {
  const s = table[state];
  if (!s) return null;
  const v = Math.max(0, Number(value) || 0);
  if (s.formula && v <= s.formula.upTo) {
    const k = v / 1000;
    return s.formula.a * k * k + s.formula.b * k;
  }
  if (s.homeBrackets && v <= s.homeBrackets.upTo) return fromBrackets(v, s.homeBrackets.brackets);
  return fromBrackets(v, s.brackets);
}

/** Duty after first home buyer relief, with how the relief applied. */
function firstHomeDuty(full, value, rule) {
  if (!rule || rule.method === 'none') return { duty: full, relief: 'none' };
  if (rule.method === 'exempt') return { duty: 0, relief: 'exempt' };
  if (rule.method === 'deduction') {
    const hit = rule.deductions.find(([below]) => value < below);
    const d = hit ? hit[1] : 0;
    const duty = Math.max(0, full - d);
    return { duty, relief: d <= 0 ? 'none' : duty === 0 ? 'exempt' : 'reduced' };
  }
  if (value <= rule.exemptUpTo) return { duty: 0, relief: 'exempt' };
  if (value >= rule.concessionUpTo) return { duty: full, relief: 'none' };
  if (rule.method === 'rate') return { duty: Math.min(full, (value - rule.exemptUpTo) * rule.rate), relief: 'reduced' };
  // linear: relief phases out evenly between the two thresholds.
  const share = (value - rule.exemptUpTo) / (rule.concessionUpTo - rule.exemptUpTo);
  return { duty: full * share, relief: 'reduced' };
}

/**
 * Stamp duty estimate.
 * newHome only matters for a first home buyer. Returns null when the state's
 * relief for a new home can't be worked out from the price alone.
 * @param {{ state: string, price: number, firstHomeBuyer?: boolean, newHome?: boolean, asOf?: string, table?: object }} p
 * @returns {{ state, duty, fullDuty, relief: 'none'|'exempt'|'reduced', firstHomeText, office } | null}
 */
function estimateStampDuty({ state, price, firstHomeBuyer = false, newHome = false, asOf, table: given } = {}) {
  const st = String(state || '').toUpperCase();
  if (!STATES.includes(st)) return null;
  // Lazy require: the engine requires this module too.
  const table = given || require('./forecast-engine').forecastContext(asOf).forecast.stampDuty;
  if (!table || !table.states[st]) return null;
  const value = Math.max(0, Number(price) || 0);
  const full = generalDuty(st, value, table.states);
  const s = table.states[st];
  const rule = (firstHomeBuyer && newHome && s.firstHomeNew) || s.firstHome;
  if (rule && rule.method === 'unavailable') return null;
  const r = firstHomeBuyer ? firstHomeDuty(full, value, rule) : { duty: full, relief: 'none' };
  return {
    state: st,
    duty: Math.round(r.duty),
    fullDuty: Math.round(full),
    relief: r.relief,
    firstHomeText: rule ? rule.text : null,
    office: s.label,
  };
}

module.exports = { STATES, estimateStampDuty, generalDuty, fromBrackets };
