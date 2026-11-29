'use strict';
// lib/forecast-scenario.js — pure helpers between the user's records and the
// Forecast engine: settings/event validation, wizard defaults, live balances
// and the account lists the "Create a forecast" wizard reviews.
// No I/O; db/forecast.js loads the raw records.

const { EVENT_TYPES, EVENT_LABELS, lifestyleOptions, forecastContext } = require('./forecast-engine');

const STATES = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'];
const LIFESTYLES = ['frugal', 'reasonable', 'same', 'lavish', 'custom'];
const MAX_EVENTS = 30;
const MAX_SCENARIOS = 10;
const MONEY_MAX = 1_000_000_000;

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Whole years between a YYYY-MM-DD birth date and asOf. */
function ageOn(dob, asOf) {
  if (!isDate(dob) || !isDate(asOf)) return null;
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = asOf.split('-').map(Number);
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age--;
  return age >= 0 && age < 120 ? age : null;
}

// ─── Validation ──────────────────────────────────────────────────────────────

function moneyField(errors, key, v, { max = MONEY_MAX, required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) errors[key] = 'Enter an amount.';
    return 0;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) { errors[key] = `Enter an amount between $0 and $${max.toLocaleString('en-AU')}.`; return 0; }
  return Math.round(n * 100) / 100;
}

function numberField(errors, key, v, lo, hi, fallback, message) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) { errors[key] = message || `Enter a number between ${lo} and ${hi}.`; return fallback; }
  return n;
}

/**
 * Validates scenario settings (wizard answers + "Customise data").
 * Unknown keys are dropped. Returns { settings, errors }.
 */
function validateSettings(input, { asOf } = {}) {
  const s = input && typeof input === 'object' ? input : {};
  const errors = {};
  const out = {};
  if (s.dateOfBirth) {
    if (!isDate(s.dateOfBirth)) errors.dateOfBirth = 'Enter your date of birth as DD/MM/YYYY.';
    else {
      const age = ageOn(s.dateOfBirth, asOf || new Date().toISOString().slice(0, 10));
      if (age == null || age < 18 || age > 99) errors.dateOfBirth = 'Forecasts are available from age 18 to 99.';
      else out.dateOfBirth = s.dateOfBirth;
    }
  } else out.dateOfBirth = null;
  out.state = STATES.includes(String(s.state || '').toUpperCase()) ? String(s.state).toUpperCase() : null;
  out.postcode = /^\d{4}$/.test(String(s.postcode || '')) ? String(s.postcode) : null;
  out.dependants = Math.round(numberField(errors, 'dependants', s.dependants, 0, 12, 0));
  out.partner = !!s.partner;
  out.partnerIncome = out.partner ? moneyField(errors, 'partnerIncome', s.partnerIncome) : 0;
  out.annualIncome = moneyField(errors, 'annualIncome', s.annualIncome);
  out.incomeGrowthPct = numberField(errors, 'incomeGrowthPct', s.incomeGrowthPct, -10, 20, 3, 'Enter a growth rate between -10% and 20%.');
  out.additionalIncome = moneyField(errors, 'additionalIncome', s.additionalIncome);
  out.monthlyExpenses = moneyField(errors, 'monthlyExpenses', s.monthlyExpenses, { max: 10_000_000 });
  out.lifestyle = LIFESTYLES.includes(s.lifestyle) ? s.lifestyle : 'reasonable';
  out.retirementSpendMonthly = out.lifestyle === 'custom' ? moneyField(errors, 'retirementSpendMonthly', s.retirementSpendMonthly, { max: 10_000_000, required: true }) : null;
  out.retire = s.retire !== false;
  out.retirementAge = Math.round(numberField(errors, 'retirementAge', s.retirementAge, 40, 85, 67, 'Enter a retirement age between 40 and 85.'));
  out.voluntaryConcessional = moneyField(errors, 'voluntaryConcessional', s.voluntaryConcessional, { max: 1_000_000 });
  out.lifeExpectancy = Math.round(numberField(errors, 'lifeExpectancy', s.lifeExpectancy, 60, 110, forecastContext(asOf).forecast.lifeExpectancy.defaultPlanningAge, 'Enter an age between 60 and 110.'));
  out.legacy = !!s.legacy;
  out.legacyAmount = out.legacy ? moneyField(errors, 'legacyAmount', s.legacyAmount) : 0;
  if (out.retire && out.retirementAge >= out.lifeExpectancy) errors.retirementAge = 'Retirement age must be before your planning age.';
  return { settings: out, errors };
}

const EVENT_FIELDS = {
  buy_home: { money: ['price', 'purchaseCosts', 'currentRent'], pct: ['depositPct', 'interestRate'], ints: { loanTermYears: [1, 40] }, enums: { paymentType: ['loan', 'cash'], region: STATES }, bools: ['payingRent'] },
  sell_home: { money: ['price'], pct: [], ints: {}, enums: {}, bools: [] },
  have_kid: { money: ['monthlyCost'], pct: [], ints: { years: [1, 30] }, enums: {}, bools: [] },
  education_savings: { money: ['amount'], pct: [], ints: {}, enums: {}, bools: [] },
  windfall: { money: ['amount'], pct: [], ints: {}, enums: { destination: ['cash', 'investments', 'super'] }, bools: [] },
  additional_income: { money: ['amount'], pct: [], ints: { endYear: [1900, 2200] }, enums: {}, bools: [] },
  equity: { money: ['amount'], pct: [], ints: {}, enums: {}, bools: [] },
  custom: { money: ['amount'], pct: [], ints: { repeatYears: [1, 80] }, enums: { direction: ['income', 'expense'] }, bools: [] },
};
const REQUIRED_MONEY = { buy_home: 'price', have_kid: 'monthlyCost', education_savings: 'amount', windfall: 'amount', additional_income: 'amount', equity: 'amount', custom: 'amount' };

/**
 * Validates a list of life events. Returns { events, errors } where errors is
 * keyed by event index. Year must fall between this year and +80.
 */
function validateEvents(list, { asOf } = {}) {
  const errors = {};
  if (!Array.isArray(list)) return { events: [], errors: list == null ? {} : { list: 'Events must be a list.' } };
  if (list.length > MAX_EVENTS) return { events: [], errors: { list: `A scenario can hold up to ${MAX_EVENTS} events.` } };
  const thisYear = Number(String(asOf || new Date().toISOString()).slice(0, 4));
  const events = [];
  list.forEach((raw, i) => {
    const e = raw && typeof raw === 'object' ? raw : {};
    const err = {};
    if (!EVENT_TYPES.includes(e.type)) { errors[i] = { type: 'Unknown event type.' }; return; }
    const f = EVENT_FIELDS[e.type];
    const out = {
      id: typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) ? e.id : `e${i + 1}`,
      type: e.type,
      title: String(e.title || EVENT_LABELS[e.type]).trim().slice(0, 60) || EVENT_LABELS[e.type],
      enabled: e.enabled !== false,
    };
    const year = Number(e.year);
    if (!Number.isInteger(year) || year < thisYear || year > thisYear + 80) err.year = `Choose a year from ${thisYear} to ${thisYear + 80}.`;
    out.year = Number.isInteger(year) ? year : thisYear + 1;
    for (const k of f.money) out[k] = e[k] === undefined || e[k] === null || e[k] === '' ? (k === 'price' && e.type === 'sell_home' ? null : 0) : moneyField(err, k, e[k]);
    for (const k of f.pct) out[k] = numberField(err, k, e[k], 0, 100, k === 'depositPct' ? 20 : 6, 'Enter a percentage between 0 and 100.');
    for (const [k, [lo, hi]] of Object.entries(f.ints)) if (e[k] !== undefined && e[k] !== null && e[k] !== '') out[k] = Math.round(numberField(err, k, e[k], lo, hi, lo));
    for (const [k, values] of Object.entries(f.enums)) out[k] = values.includes(e[k]) ? e[k] : values[0];
    for (const k of f.bools) out[k] = !!e[k];
    if (e.type === 'buy_home') { out.loanTermYears = out.loanTermYears || 30; if (!out.region) out.region = null; }
    if (e.type === 'custom' && !e.direction) out.direction = 'expense';
    if (e.type === 'windfall' && !e.destination) out.destination = 'investments';
    if (e.type === 'additional_income' && out.endYear && out.endYear < out.year) err.endYear = 'End year must be on or after the start year.';
    const req = REQUIRED_MONEY[e.type];
    if (req && !(out[req] > 0)) err[req] = 'Enter an amount.';
    if (Object.keys(err).length) errors[i] = err;
    events.push(out);
  });
  return { events, errors };
}

// ─── Balances, defaults and wizard lists ─────────────────────────────────────

const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const counted = (row) => row && row.include_in_net_worth !== false;

function debtBucket(kind, label) {
  const k = `${kind || ''} ${label || ''}`.toLowerCase();
  if (/mortgage|home.?loan/.test(k)) return 'mortgage';
  if (/credit|card/.test(k)) return 'creditCards';
  if (/hecs|help|student/.test(k)) return 'hecs';
  if (/loan|car|personal|vehicle/.test(k)) return 'loans';
  return 'otherDebts';
}

/**
 * Live balances for the engine from the shared asset summary (db/assets.js
 * getAssetSummary — the same numbers as the net-worth page) with debts split
 * by kind for the liabilities table.
 */
function balancesFromRecords({ summary = {}, debts = [] } = {}) {
  const b = {
    cash: n(summary.cashTotal), investments: n(summary.investmentsTotal), super: n(summary.superTotal),
    property: n(summary.propertyTotal), other: n(summary.otherAssetsTotal),
    mortgage: n(summary.propertyMortgageTotal), loans: 0, creditCards: 0, hecs: 0, otherDebts: 0,
  };
  let split = 0;
  for (const d of debts.filter(counted)) {
    const bal = Math.max(0, n(d.balance));
    b[debtBucket(d.kind, d.label)] += bal;
    split += bal;
  }
  // Keep the debts total identical to the summary (e.g. canonical totals).
  const rest = n(summary.debtsTotal) - split;
  if (Math.abs(rest) >= 1) b.otherDebts = Math.max(0, b.otherDebts + rest);
  return b;
}

/** Wizard defaults from the profile, merged income and expenses. */
function defaultSettings({ profile = {}, summary = {} } = {}, { asOf } = {}) {
  const ctx = forecastContext(asOf);
  const address = profile.address || {};
  return {
    dateOfBirth: isDate(profile.date_of_birth) ? profile.date_of_birth : null,
    state: STATES.includes(String(address.state || '').toUpperCase()) ? String(address.state).toUpperCase() : null,
    postcode: /^\d{4}$/.test(String(address.postcode || '')) ? String(address.postcode) : null,
    dependants: Number.isInteger(profile.dependants) ? profile.dependants : 0,
    partner: false,
    partnerIncome: 0,
    annualIncome: Math.round(n(summary.incomeTotal) > 0 ? n(summary.incomeTotal) : n(profile.annual_income)),
    incomeGrowthPct: 3,
    additionalIncome: 0,
    monthlyExpenses: Math.round(n(profile.monthly_expenses)),
    lifestyle: 'reasonable',
    retirementSpendMonthly: null,
    retire: true,
    retirementAge: n(profile.retirement_age) >= 40 && n(profile.retirement_age) <= 85 ? Math.round(n(profile.retirement_age)) : 67,
    voluntaryConcessional: 0,
    lifeExpectancy: ctx.forecast.lifeExpectancy.defaultPlanningAge,
    legacy: false,
    legacyAmount: 0,
  };
}

/** Accounts grouped by institution for "Review your accounts". */
function accountGroups({ accounts = {} } = {}) {
  const groups = new Map();
  const add = (institution, row) => {
    const key = (institution || 'Manual accounts').trim() || 'Manual accounts';
    if (!groups.has(key)) groups.set(key, { institution: key, accounts: [] });
    groups.get(key).accounts.push(row);
  };
  for (const a of (accounts.cash || []).filter(counted)) add(a.institution, { label: a.label || 'Bank account', kind: 'cash', balance: n(a.balance) });
  for (const a of (accounts.investments || []).filter(counted)) add(a.institution || null, { label: a.name || 'Investment', kind: 'investment', balance: n(a.value) });
  for (const a of (accounts.super || []).filter(counted)) add(a.fund_name, { label: a.label || 'Super account', kind: 'super', balance: n(a.balance) });
  for (const a of (accounts.properties || []).filter(counted)) add('Property', { label: a.label || 'Property', kind: 'property', balance: n(a.value) });
  for (const a of (accounts.other || []).filter(counted)) add('Other assets', { label: a.label || 'Other asset', kind: 'other', balance: n(a.value) });
  return [...groups.values()];
}

/** Debts and mortgages for "Review your liabilities". */
function liabilityList({ debts = [], accounts = {} } = {}) {
  const out = [];
  for (const d of debts.filter(counted)) out.push({ label: d.label || 'Debt', kind: debtBucket(d.kind, d.label), balance: n(d.balance), interestRate: n(d.interest_rate) || null });
  for (const p of (accounts.properties || []).filter(counted)) if (n(p.mortgage_balance) > 0) out.push({ label: `${p.label || 'Property'} mortgage`, kind: 'mortgage', balance: n(p.mortgage_balance), interestRate: null });
  return out;
}

/** Current age: date of birth in the settings, else the profile's age. */
function currentAge(settings, profile, asOf) {
  return ageOn(settings && settings.dateOfBirth, asOf) ?? (n(profile && profile.age) || 30);
}

/** Wizard setup payload: defaults, accounts, liabilities and lifestyle anchors. */
function buildSetup(records, { asOf } = {}) {
  const ctx = forecastContext(asOf);
  const defaults = defaultSettings(records, { asOf });
  const le = ctx.forecast.lifeExpectancy;
  return {
    asOf,
    defaults,
    accounts: accountGroups(records),
    liabilities: liabilityList(records),
    lifestyle: {
      single: lifestyleOptions({ partner: false, monthlyExpenses: defaults.monthlyExpenses }, ctx),
      couple: lifestyleOptions({ partner: true, monthlyExpenses: defaults.monthlyExpenses }, ctx),
    },
    lifeExpectancy: { male: le.atBirthMale, female: le.atBirthFemale, source: le.asAt, default: le.defaultPlanningAge },
    rules: {
      sgRate: ctx.super.sgRate, concessionalCap: ctx.super.concessionalCap, nonConcessionalCap: ctx.super.nonConcessionalCap,
      preservationAge: ctx.super.preservationAgeDefault, agePensionAge: ctx.forecast.agePension.qualifyingAge, fy: ctx.fy,
    },
    stateRevenueOffices: ctx.forecast.stateRevenueOffices,
  };
}

/** Engine input for a scenario against the user's live records. */
function engineInput(records, settings, events, { asOf } = {}) {
  return {
    asOf,
    age: currentAge(settings, records.profile, asOf),
    balances: balancesFromRecords(records),
    settings,
    events,
  };
}

module.exports = {
  STATES, LIFESTYLES, MAX_EVENTS, MAX_SCENARIOS,
  ageOn, validateSettings, validateEvents, balancesFromRecords, defaultSettings, accountGroups, liabilityList,
  currentAge, buildSetup, engineInput, debtBucket,
};
