'use strict';
// lib/equity.js — pure maths for the Equity pages (redesign session 3,
// HEL-153..156). No I/O: db/equity.js loads rows, routes/equity.js shapes the
// response, and test/equity*.test.js covers every function here.
//
// Australian employee share schemes (ITAA 1997 Division 83A): options, rights
// (including RSU-style rights) and shares; tax-deferred or taxed-upfront
// schemes; the startup concession. Every figure is an educational estimate.
//
// Dates are plain 'YYYY-MM-DD' strings handled by calendar parts, so results
// never shift with the server's time zone. Postgres NUMERIC columns arrive as
// strings, so every amount goes through num() before arithmetic.

const { getConstants } = require('./au-constants');
const { estimateTax } = require('./tax');

const GRANT_TYPES = ['option', 'right', 'share'];
const COMPANY_TYPES = ['listed', 'private'];
const TAX_TREATMENTS = ['deferred', 'upfront', 'startup'];
const FREQUENCIES = { monthly: 1, quarterly: 3, yearly: 12 };
const EMPLOYMENT = ['employed', 'left'];

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (n) => Math.round(num(n) * 100) / 100;

// ─── Dates ───────────────────────────────────────────────────────────────────

function parseDay(s) {
  const m = typeof s === 'string' && s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return { y, m: mo, d };
}
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
const SYDNEY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' });
const pad = (n) => String(n).padStart(2, '0');
const iso = ({ y, m, d }) => `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;

/** Day as 'YYYY-MM-DD' from a Date / string (the Sydney calendar for Date objects, like Investments). */
function toDay(value) {
  if (typeof value === 'string' && parseDay(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value || Date.now());
  return SYDNEY_DAY.format(d);
}

// Years accepted for grant and vesting dates. A year typed as "20" arrives as 0020.
const MIN_YEAR = 1970;
const MAX_YEAR = 2100;
const saneYear = (day) => { const p = parseDay(day); return !!p && p.y >= MIN_YEAR && p.y <= MAX_YEAR; };

/** Add whole calendar months, clamping to the end of a shorter month (31 Jan + 1 = 28/29 Feb). */
function addMonths(day, months) {
  const p = parseDay(day);
  if (!p) return null;
  const total = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(total / 12); const m = (total % 12) + 1;
  return iso({ y, m, d: Math.min(p.d, daysInMonth(y, m)) });
}

/** Whole months elapsed from `start` to `asOf` (negative before the start). */
function monthsBetween(start, asOf) {
  const a = parseDay(start); const b = parseDay(asOf);
  if (!a || !b) return 0;
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  // A month counts once its anniversary day is reached (clamped at month end).
  const anniversary = Math.min(a.d, daysInMonth(b.y, b.m));
  if (months > 0 && b.d < anniversary) months -= 1;
  if (months < 0 && b.d > Math.min(a.d, daysInMonth(b.y, b.m))) months += 1;
  return months;
}

// ─── Vesting ─────────────────────────────────────────────────────────────────

function scheduleOf(grant) {
  const period = Math.round(num(grant.vesting_months));
  if (!grant.has_schedule || period <= 0) return null;
  return {
    start: parseDay(grant.vesting_start) ? grant.vesting_start.slice(0, 10) : String(grant.grant_date || '').slice(0, 10),
    period,
    cliff: Math.max(0, Math.min(period, Math.round(num(grant.cliff_months)))),
    step: FREQUENCIES[grant.vesting_frequency] || 1,
  };
}

/** Units vested `m` whole months into a schedule (whole units, all at the end). */
function unitsAtMonth(quantity, s, m) {
  if (m < s.cliff || m <= 0) return 0;
  if (m >= s.period) return quantity;
  return Math.floor((quantity * Math.floor(m / s.step) * s.step) / s.period);
}

/** Vested units of a grant on `asOf`. No schedule = everything vests on the grant date. */
function vestedUnits(grant, asOf) {
  const quantity = Math.max(0, Math.floor(num(grant.quantity)));
  const s = scheduleOf(grant);
  if (!s) {
    const g = parseDay(String(grant.grant_date || ''));
    return g && String(grant.grant_date).slice(0, 10) <= toDay(asOf) ? quantity : 0;
  }
  if (!parseDay(s.start)) return 0;
  return unitsAtMonth(quantity, s, monthsBetween(s.start, toDay(asOf)));
}

/** Every date on which units vest: [{ date, units, cumulative }]. */
function vestingEvents(grant) {
  const quantity = Math.max(0, Math.floor(num(grant.quantity)));
  const s = scheduleOf(grant);
  if (!s) {
    const day = String(grant.grant_date || '').slice(0, 10);
    return parseDay(day) && quantity > 0 ? [{ date: day, units: quantity, cumulative: quantity }] : [];
  }
  if (!parseDay(s.start)) return [];
  const events = [];
  let prev = 0;
  for (let m = 1; m <= s.period; m++) {
    const units = unitsAtMonth(quantity, s, m);
    if (units > prev) events.push({ date: addMonths(s.start, m), units: units - prev, cumulative: units });
    prev = units;
  }
  return events;
}

/** "Immediate · No cliff", "4 years monthly · 1 year cliff". */
function scheduleLabel(grant) {
  const s = scheduleOf(grant);
  if (!s) return { title: 'Immediate', detail: 'No cliff' };
  const span = (months) => (months % 12 === 0 ? `${months / 12} year${months === 12 ? '' : 's'}` : `${months} month${months === 1 ? '' : 's'}`);
  const freq = { 1: 'monthly', 3: 'quarterly', 12: 'yearly' }[s.step];
  return { title: `${span(s.period)}, ${freq}`, detail: s.cliff ? `${span(s.cliff)} cliff` : 'No cliff' };
}

// ─── Value ───────────────────────────────────────────────────────────────────

function companyPrice(company) { return Math.max(0, num(company && company.latest_share_price)); }
function companyMarketValue(company) {
  const mv = num(company && company.market_value);
  return mv > 0 ? mv : companyPrice(company);
}

/**
 * One grant on `asOf`. Options: unexercised units are worth the spread
 * (price − exercise price, never below 0); exercised options, rights and
 * shares are worth the full latest share price. Before tax.
 */
function grantView(grant, company, asOf) {
  const quantity = Math.max(0, Math.floor(num(grant.quantity)));
  const vested = Math.min(quantity, vestedUnits(grant, asOf));
  const unvested = quantity - vested;
  const isOption = grant.grant_type === 'option';
  const exercised = isOption || grant.grant_type === 'right' ? Math.min(vested, Math.max(0, Math.floor(num(grant.exercised)))) : 0;
  const price = companyPrice(company);
  const strike = Math.max(0, num(grant.exercise_price));
  const perUnvested = isOption ? Math.max(0, price - strike) : price;
  const vestedValue = round2(exercised * price + (vested - exercised) * perUnvested);
  const unvestedValue = round2(unvested * perUnvested);
  const today = toDay(asOf);
  const events = vestingEvents(grant);
  const next = events.find((e) => e.date > today);
  return {
    quantity, vested, unvested, exercised,
    vestedValue, unvestedValue, value: round2(vestedValue + unvestedValue),
    nextVestDate: next ? next.date : null,
    finalVestDate: events.length ? events[events.length - 1].date : null,
    schedule: scheduleLabel(grant),
    deferralDeadline: deferralDeadline(grant, asOf),
  };
}

/** Latest possible deferred taxing point: grant date + the legislated maximum (15 years). */
function deferralDeadline(grant, asOf) {
  if (grant.tax_treatment !== 'deferred' || !parseDay(String(grant.grant_date || ''))) return null;
  const years = getConstants(toDay(asOf)).ess.maxDeferralYears;
  return addMonths(String(grant.grant_date || '').slice(0, 10), years * 12);
}

/** Totals for a company's grants (each already run through grantView). */
function companySummary(views) {
  const t = { netGrantValue: 0, vestedValue: 0, unvestedValue: 0, vestedUnits: 0, unvestedUnits: 0, totalUnits: 0 };
  for (const v of views) {
    t.vestedValue += v.vestedValue; t.unvestedValue += v.unvestedValue;
    t.vestedUnits += v.vested; t.unvestedUnits += v.unvested; t.totalUnits += v.quantity;
  }
  t.vestedValue = round2(t.vestedValue); t.unvestedValue = round2(t.unvestedValue);
  t.netGrantValue = round2(t.vestedValue + t.unvestedValue);
  return t;
}

// First accepted year to the last possible vesting month (MAX_YEAR + 15 years).
const MAX_CHART_MONTHS = (MAX_YEAR + 16 - MIN_YEAR) * 12;
const monthKey = (day) => day.slice(0, 7);
const monthEnd = (key) => { const [y, m] = key.split('-').map(Number); return `${key}-${pad(daysInMonth(y, m))}`; };
const nextMonth = (key) => addMonths(`${key}-01`, 1).slice(0, 7);

/**
 * Month-by-month vesting chart for a company: from the month before the first
 * vest to the later of the last vest and `asOf`. Each point holds the units
 * vested by the end of that month, the units granted so far, and what vested
 * in that month per grant (valued at today's latest share price).
 */
function vestingSchedule(grants, company, asOf) {
  const today = toDay(asOf);
  const perGrant = grants.map((g) => ({ g, events: vestingEvents(g), view: grantView(g, company, today) }));
  const dates = perGrant.flatMap((p) => p.events.map((e) => e.date));
  if (!dates.length) return [];
  dates.sort();
  // Grants saved before years were checked can start in the year 0020: chart them from MIN_YEAR.
  let key = [monthKey(addMonths(dates[0], -1)), `${MIN_YEAR}-01`].sort()[1];
  const lastKey = [monthKey(dates[dates.length - 1]), monthKey(today)].sort()[1];
  const price = companyPrice(company);
  const points = [];
  for (let guard = 0; key <= lastKey && guard < MAX_CHART_MONTHS; guard++, key = nextMonth(key)) {
    const end = monthEnd(key);
    let vested = 0; let total = 0; let vestedValue = 0;
    const events = [];
    for (const { g, events: ev } of perGrant) {
      const granted = String(g.grant_date || '').slice(0, 10);
      if (granted && granted <= end) total += Math.floor(num(g.quantity));
      const v = vestedUnits(g, end);
      vested += v;
      const unit = g.grant_type === 'option' ? Math.max(0, price - Math.max(0, num(g.exercise_price))) : price;
      vestedValue += v * unit;
      const inMonth = ev.filter((e) => monthKey(e.date) === key).reduce((s, e) => s + e.units, 0);
      if (inMonth) events.push({ grantId: g.id, grantRef: g.grant_ref, units: inMonth, value: round2(inMonth * unit) });
    }
    points.push({
      month: key, vested, total, vestedValue: round2(vestedValue), events,
      monthUnits: events.reduce((s, e) => s + e.units, 0),
      monthValue: round2(events.reduce((s, e) => s + e.value, 0)),
    });
  }
  return points;
}

// ─── Exercise cost and ESS tax estimate ──────────────────────────────────────

/**
 * Extra tax on `extra` income on top of `baseIncome`, using lib/tax.js
 * (resident brackets, low income tax offset, Medicare levy, HELP repayment). Education only.
 */
function incrementalTax(baseIncome, extra, hecsBalance, date) {
  const add = Math.max(0, num(extra));
  if (add <= 0) return 0;
  const base = Math.max(0, num(baseIncome));
  const total = (income) => {
    const r = estimateTax({ annual_income: income, hecs_balance: Math.max(0, num(hecsBalance)) }, date);
    return r.hasData ? r.total : 0;
  };
  return Math.max(0, total(base + add) - total(base));
}

/**
 * What it would cost to exercise the vested, unexercised options today, and an
 * estimate of the tax at the deferred taxing point. Tax-deferred options and
 * rights: the discount (market value − exercise price per unit) is assessable
 * income in that year. Taxed-upfront grants were taxed at grant; startup
 * concession grants are taxed under CGT on sale instead, so neither adds tax here.
 */
function exerciseEstimate(grants, company, { income = 0, hecsBalance = 0, asOf } = {}) {
  const today = toDay(asOf);
  const mv = companyMarketValue(company);
  let cost = 0; let discount = 0; let units = 0;
  for (const g of grants) {
    if (g.grant_type !== 'option' && g.grant_type !== 'right') continue;
    const vested = vestedUnits(g, today);
    const open = Math.max(0, vested - Math.min(vested, Math.max(0, Math.floor(num(g.exercised)))));
    if (!open) continue;
    const strike = Math.max(0, num(g.exercise_price));
    units += open;
    if (g.grant_type === 'option') cost += open * strike;
    if (g.tax_treatment === 'deferred') discount += open * Math.max(0, mv - strike);
  }
  cost = round2(cost);
  discount = round2(discount);
  const tax = round2(incrementalTax(income, discount, hecsBalance, today));
  return { units, cost, tax, total: round2(cost + tax), discount, incomeUsed: Math.max(0, num(income)) };
}

// ─── Net worth ───────────────────────────────────────────────────────────────

/**
 * Visible vested equity (HEL-156): the vested value of every grant the user
 * chose to show in net worth. Unvested units never count. `companies` carry
 * their `grants`.
 */
function visibleEquity(companies, asOf) {
  const accounts = [];
  for (const c of companies || []) {
    for (const g of c.grants || []) {
      if (!g.show_in_net_worth) continue;
      const v = grantView(g, c, asOf);
      accounts.push({ id: `equity:${g.id}`, label: `${c.name}${g.grant_ref ? ` ${g.grant_ref}` : ''}`, value: v.vestedValue });
    }
  }
  return { total: round2(accounts.reduce((s, a) => s + a.value, 0)), accounts };
}

// ─── Input validation ────────────────────────────────────────────────────────

const MAX_MONEY = 1e9;
const MAX_UNITS = 1e10;

function money(v, field, { required, positive } = {}) {
  if (v === undefined || v === null || v === '') return required ? { error: `${field} is required.` } : { value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) return { error: `${field} must be a dollar amount.` };
  if (positive && n <= 0) return { error: `${field} must be more than $0.` };
  return { value: Math.round(n * 10000) / 10000 };
}

function pick(body, allowed) {
  const unknown = Object.keys(body || {}).filter((k) => !allowed.includes(k));
  return unknown.length ? `Unknown fields: ${unknown.join(', ')}.` : null;
}

const COMPANY_FIELDS = ['name', 'company_type', 'market_value', 'latest_share_price', 'employment_status'];

/** Company create / patch. Returns { value } (only the given fields when partial) or { error }. */
function validateCompany(body, { partial = false } = {}) {
  const b = body || {};
  const bad = pick(b, COMPANY_FIELDS);
  if (bad) return { error: bad };
  const out = {};
  if (!partial || 'name' in b) {
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || name.length > 80) return { error: 'Add a company name (up to 80 characters).' };
    out.name = name;
  }
  if (!partial || 'company_type' in b) {
    if (!COMPANY_TYPES.includes(b.company_type)) return { error: 'Choose listed or private.' };
    out.company_type = b.company_type;
  }
  for (const [field, label] of [['market_value', 'Market value'], ['latest_share_price', 'Latest share price']]) {
    if (!partial || field in b) {
      const r = money(b[field], label, { required: true, positive: true });
      if (r.error) return r;
      out[field] = r.value;
    }
  }
  if ('employment_status' in b) {
    if (!EMPLOYMENT.includes(b.employment_status)) return { error: 'Choose an employment status.' };
    out.employment_status = b.employment_status;
  } else if (!partial) out.employment_status = 'employed';
  if (partial && !Object.keys(out).length) return { error: 'Nothing to update.' };
  return { value: out };
}

const GRANT_FIELDS = [
  'grant_type', 'grant_ref', 'quantity', 'grant_date', 'exercise_price', 'exercised', 'tax_treatment',
  'has_schedule', 'vesting_start', 'vesting_months', 'cliff_months', 'vesting_frequency', 'show_in_net_worth',
];

/**
 * Grant create / patch. `existing` (on patch) supplies the fields the body
 * leaves out so cross-field rules (cliff ≤ period, exercised ≤ quantity
 * and ≤ units vested by `asOf`,
 * startup only for private companies) are always checked on the merged row.
 */
function validateGrant(body, { partial = false, existing = null, companyType = 'private', asOf } = {}) {
  const b = body || {};
  const bad = pick(b, GRANT_FIELDS);
  if (bad) return { error: bad };
  const has = (k) => !partial || k in b;
  const out = {};
  if (has('grant_type')) {
    if (!GRANT_TYPES.includes(b.grant_type)) return { error: 'Choose option, right or share.' };
    out.grant_type = b.grant_type;
  }
  if (has('grant_ref')) {
    const ref = typeof b.grant_ref === 'string' ? b.grant_ref.trim() : '';
    if (!ref || ref.length > 40) return { error: 'Add a grant ID (up to 40 characters).' };
    out.grant_ref = ref;
  }
  if (has('quantity')) {
    const q = Number(b.quantity);
    if (!Number.isInteger(q) || q <= 0 || q > MAX_UNITS) return { error: 'Quantity must be a whole number above 0.' };
    out.quantity = q;
  }
  if (has('grant_date')) {
    if (!parseDay(b.grant_date)) return { error: 'Add a valid date.' };
    if (!saneYear(b.grant_date)) return { error: 'Check the year of the grant date. Enter all four digits, for example 2024.' };
    out.grant_date = b.grant_date.slice(0, 10);
  }
  if (has('exercise_price')) {
    const r = money(b.exercise_price === undefined || b.exercise_price === '' ? 0 : b.exercise_price, 'Price');
    if (r.error) return r;
    out.exercise_price = r.value || 0;
  }
  if ('exercised' in b || !partial) {
    const e = b.exercised === undefined || b.exercised === '' ? 0 : Number(b.exercised);
    if (!Number.isInteger(e) || e < 0 || e > MAX_UNITS) return { error: 'Exercised must be a whole number.' };
    out.exercised = e;
  }
  if (has('tax_treatment')) {
    const t = b.tax_treatment === undefined ? 'deferred' : b.tax_treatment;
    if (!TAX_TREATMENTS.includes(t)) return { error: 'Choose a tax treatment.' };
    out.tax_treatment = t;
  }
  if (has('has_schedule')) {
    if (typeof b.has_schedule !== 'boolean') return { error: 'Say whether it has a vesting schedule.' };
    out.has_schedule = b.has_schedule;
  }
  if ('show_in_net_worth' in b) {
    if (typeof b.show_in_net_worth !== 'boolean') return { error: 'show_in_net_worth must be true or false.' };
    out.show_in_net_worth = b.show_in_net_worth;
  }
  const merged = { ...(existing || {}), ...out };
  for (const k of ['vesting_start', 'vesting_months', 'cliff_months', 'vesting_frequency']) if (k in b) merged[k] = b[k];
  if (merged.has_schedule) {
    const start = merged.vesting_start || merged.grant_date;
    if (!parseDay(String(start || ''))) return { error: 'Add a valid vesting start date.' };
    // Only when the date is being set, so older rows can still be shown or hidden in net worth.
    if (('vesting_start' in b || 'grant_date' in b) && !saneYear(String(start))) {
      return { error: 'Check the year of the vesting start date. Enter all four digits, for example 2024.' };
    }
    const months = Number(merged.vesting_months);
    if (!Number.isInteger(months) || months < 1 || months > 180) return { error: 'Vesting period must be 1 to 180 months.' };
    const cliff = merged.cliff_months === undefined || merged.cliff_months === null || merged.cliff_months === '' ? 0 : Number(merged.cliff_months);
    if (!Number.isInteger(cliff) || cliff < 0 || cliff > months) return { error: 'The cliff must be between 0 months and the vesting period.' };
    const freq = merged.vesting_frequency || 'monthly';
    if (!FREQUENCIES[freq]) return { error: 'Choose how often it vests.' };
    Object.assign(out, { vesting_start: String(start).slice(0, 10), vesting_months: months, cliff_months: cliff, vesting_frequency: freq });
  } else if (has('has_schedule')) {
    Object.assign(out, { vesting_start: null, vesting_months: null, cliff_months: null, vesting_frequency: null });
  }
  const final = { ...(existing || {}), ...out };
  if (num(final.exercised) > num(final.quantity)) return { error: 'Exercised can’t be more than the quantity.' };
  if (final.grant_type === 'share' && num(final.exercised) > 0) return { error: 'Shares can’t be exercised.' };
  if (num(final.exercised) > 0 && ['exercised', 'quantity', 'grant_date', 'has_schedule', 'vesting_start', 'vesting_months', 'cliff_months', 'vesting_frequency'].some((k) => k in b)) {
    const vested = vestedUnits(final, asOf);
    if (num(final.exercised) > vested) return { error: `Exercised can’t be more than the ${vested.toLocaleString('en-AU')} units vested so far.` };
  }
  if (final.tax_treatment === 'startup' && companyType !== 'private') return { error: 'The startup concession only applies to unlisted companies.' };
  if (partial && !Object.keys(out).length) return { error: 'Nothing to update.' };
  return { value: out };
}

// ─── Response shape ──────────────────────────────────────────────────────────

/**
 * GET /v1/equity body: each company with its grants (plus computed views),
 * summary, vesting chart and exercise estimate, and the visible equity that
 * counts in net worth. `income` / `hecsBalance` come from the user's profile.
 */
function equityOverview(companies, { income = 0, hecsBalance = 0, asOf } = {}) {
  const today = toDay(asOf);
  return {
    asOf: today,
    companies: (companies || []).map((c) => {
      const grants = (c.grants || []).map((g) => ({ ...g, view: grantView(g, c, today) }));
      return {
        ...c,
        grants,
        summary: companySummary(grants.map((g) => g.view)),
        schedule: vestingSchedule(c.grants || [], c, today),
        exercise: exerciseEstimate(c.grants || [], c, { income, hecsBalance, asOf: today }),
      };
    }),
    netWorth: visibleEquity(companies, today),
  };
}

module.exports = {
  GRANT_TYPES, COMPANY_TYPES, TAX_TREATMENTS, FREQUENCIES, EMPLOYMENT,
  parseDay, toDay, addMonths, monthsBetween,
  vestedUnits, vestingEvents, scheduleLabel,
  grantView, companySummary, vestingSchedule, deferralDeadline,
  incrementalTax, exerciseEstimate, visibleEquity,
  validateCompany, validateGrant, equityOverview,
};
