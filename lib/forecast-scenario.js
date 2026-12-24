'use strict';
// lib/forecast-scenario.js — pure helpers between the user's records and the
// Forecast engine: settings/event validation, wizard defaults, live balances
// and the account lists the "Create a forecast" wizard reviews.
// No I/O; db/forecast.js loads the raw records.

const { debtBucket } = require('../shared/debt-kind.cjs');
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

// Keep the existing scalar conversions, but never coerce JSON objects or arrays.
const isStructured = (v) => v !== null && typeof v === 'object';
const scalarNumber = (v) => isStructured(v) ? NaN : Number(v);

function textField(errors, key, v) {
  if (isStructured(v)) {
    errors[key] = 'Enter a text value.';
    return '';
  }
  return String(v ?? '');
}

function moneyField(errors, key, v, { max = MONEY_MAX, required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) errors[key] = 'Enter an amount.';
    return 0;
  }
  const n = scalarNumber(v);
  if (!Number.isFinite(n) || n < 0 || n > max) { errors[key] = `Enter an amount between $0 and $${max.toLocaleString('en-AU')}.`; return 0; }
  return Math.round(n * 100) / 100;
}

function numberField(errors, key, v, lo, hi, fallback, message) {
  if (v === undefined || v === null || v === '') return fallback;
  const n = scalarNumber(v);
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
  const state = textField(errors, 'state', s.state).toUpperCase();
  const postcode = textField(errors, 'postcode', s.postcode);
  out.state = STATES.includes(state) ? state : null;
  out.postcode = /^\d{4}$/.test(postcode) ? postcode : null;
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
  out.nonConcessional = moneyField(errors, 'nonConcessional', s.nonConcessional, { max: 1_000_000 });
  out.legacy = !!s.legacy;
  out.legacyAmount = out.legacy ? moneyField(errors, 'legacyAmount', s.legacyAmount) : 0;
  // Customise data: own assumptions and display.
  out.portfolioGrowthPct = s.portfolioGrowthPct === undefined || s.portfolioGrowthPct === null || s.portfolioGrowthPct === ''
    ? null : numberField(errors, 'portfolioGrowthPct', s.portfolioGrowthPct, -5, 15, null, 'Enter a growth rate between -5% and 15%.');
  out.inflationPct = s.inflationPct === undefined || s.inflationPct === null || s.inflationPct === ''
    ? null : numberField(errors, 'inflationPct', s.inflationPct, 0, 10, null, 'Enter an inflation rate between 0% and 10%.');
  out.realDollars = s.realDollars !== false;
  out.privateHospitalCover = s.privateHospitalCover !== false;
  out.dependantsDob = [];
  if (Array.isArray(s.dependantsDob)) {
    for (const d of s.dependantsDob.slice(0, 12)) {
      if (d === '') continue; // no date given yet
      if (isDate(d)) out.dependantsDob.push(d);
      else errors.dependantsDob = 'Enter each date of birth as DD/MM/YYYY.';
    }
    // Dates of birth are optional: keep the number given in setup, and never
    // count fewer people than there are dates.
    out.dependants = Math.max(out.dependants, out.dependantsDob.length);
  }
  if (out.retire && out.retirementAge >= out.lifeExpectancy) errors.retirementAge = 'Retirement age must be before your planning age.';
  return { settings: out, errors };
}

const FREQUENCIES = ['one_off', 'weekly', 'fortnightly', 'monthly', 'yearly'];
const EVENT_FIELDS = {
  buy_home: { money: ['price', 'purchaseCosts', 'currentRent', 'councilRates', 'homeInsurance'], pct: ['depositPct', 'interestRate'], ints: { loanTermYears: [1, 40] }, enums: { paymentType: ['cash', 'loan'], region: STATES }, bools: ['payingRent', 'firstHomeBuyer'], text: ['postcode'] },
  sell_home: { money: ['price'], pct: ['sellingCostPct'], ints: {}, enums: {}, bools: ['mainResidence', 'payOffLoan'], text: ['property'] },
  have_kid: { money: ['costPerYear', 'monthlyCost'], pct: [], ints: { years: [1, 30] }, enums: {}, bools: [] },
  education_savings: { money: ['amount', 'feesPerYear'], pct: [], ints: { endYear: [1900, 2200], courseYears: [1, 8] }, enums: { mode: ['lump', 'school', 'university'], schoolType: ['public', 'catholic', 'independent'] }, bools: ['payUpfront'] },
  windfall: { money: ['amount'], pct: [], ints: {}, enums: { destination: ['investments', 'cash', 'super'], windfallType: ['inheritance', 'bonus', 'sale', 'gift'] }, bools: [] },
  additional_income: { money: ['amount'], pct: [], ints: { endYear: [1900, 2200] }, enums: { incomeType: ['side_business', 'rental', 'dividends'], frequency: ['yearly', ...FREQUENCIES.filter((f) => f !== 'yearly')] }, bools: ['franked'] },
  pay_down_debt: { money: ['extraMonthly'], pct: [], ints: {}, enums: { strategy: ['avalanche', 'snowball'] }, bools: [] },
  equity: { money: ['amount', 'sharePrice', 'salePrice', 'exercisePrice'], pct: [], ints: { sharesToSell: [0, 100_000_000] }, enums: {}, bools: ['listed'], text: ['company'] },
  custom: { money: ['amount'], pct: [], ints: { repeatYears: [1, 80], endYear: [1900, 2200] }, enums: { direction: ['expense', 'income'], frequency: ['', ...FREQUENCIES] }, bools: [] },
};
const REQUIRED_MONEY = { buy_home: 'price', windfall: 'amount', additional_income: 'amount', pay_down_debt: 'extraMonthly' };
const DEFAULT_PCT = { depositPct: 20, interestRate: 6, sellingCostPct: 2.5 };
const GRANT_TYPES = ['rsu', 'options'];
const VESTINGS = ['yearly3', 'yearly4', 'quarterly4', 'all'];

// The forecast launched in 2026, so no saved event starts earlier.
const FIRST_EVENT_YEAR = 2026;

/**
 * Validates a list of life events. Returns { events, errors } where errors is
 * keyed by event index. Year must fall between this year and +80. Saved events
 * stay valid once their year has passed, or one of them would block every later
 * save; the engine leaves finished ones out, and the form asks for this year on.
 */
function validateEvents(list, { asOf } = {}) {
  const errors = {};
  if (!Array.isArray(list)) return { events: [], errors: list == null ? {} : { list: 'Events must be a list.' } };
  if (list.length > MAX_EVENTS) return { events: [], errors: { list: `A scenario can hold up to ${MAX_EVENTS} events.` } };
  const thisYear = Number(String(asOf || new Date().toISOString()).slice(0, 4));
  const events = [];
  const has = (e, k) => e[k] !== undefined && e[k] !== null && e[k] !== '';
  list.forEach((raw, i) => {
    const e = raw && typeof raw === 'object' ? raw : {};
    const err = {};
    if (!EVENT_TYPES.includes(e.type)) { errors[i] = { type: 'Unknown event type.' }; return; }
    const f = EVENT_FIELDS[e.type];
    const out = {
      id: typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) ? e.id : `e${i + 1}`,
      type: e.type,
      title: textField(err, 'title', e.title || EVENT_LABELS[e.type]).trim().slice(0, 60) || EVENT_LABELS[e.type],
      enabled: e.enabled !== false,
    };
    const year = scalarNumber(e.year);
    if (!Number.isInteger(year) || year < Math.min(thisYear, FIRST_EVENT_YEAR) || year > thisYear + 80) err.year = `Choose a year from ${thisYear} to ${thisYear + 80}.`;
    out.year = Number.isInteger(year) ? year : thisYear + 1;
    for (const k of f.money) out[k] = has(e, k) ? moneyField(err, k, e[k]) : (k === 'price' && e.type === 'sell_home' ? null : has(e, k) ? 0 : null);
    for (const k of f.pct) out[k] = numberField(err, k, e[k], 0, 100, DEFAULT_PCT[k] ?? 0, 'Enter a percentage between 0 and 100.');
    for (const [k, [lo, hi]] of Object.entries(f.ints)) if (has(e, k)) out[k] = Math.round(numberField(err, k, e[k], lo, hi, lo));
    for (const [k, values] of Object.entries(f.enums)) out[k] = values.includes(e[k]) ? e[k] : values[0];
    for (const k of f.bools) out[k] = !!e[k];
    for (const k of f.text || []) out[k] = has(e, k) ? textField(err, k, e[k]).trim().slice(0, 60) : null;
    switch (e.type) {
      case 'buy_home':
        out.loanTermYears = out.loanTermYears || 30;
        if (!out.region) out.region = null;
        if (e.paymentType === 'interest_free') err.paymentType = 'Interest-free home finance is coming soon.';
        if (out.postcode && !/^\d{4}$/.test(out.postcode)) err.postcode = 'Enter a 4-digit postcode.';
        break;
      case 'sell_home':
        out.mainResidence = e.mainResidence !== false;
        out.payOffLoan = e.payOffLoan !== false;
        if (out.property && !/^[\w-]{1,40}$/.test(out.property)) out.property = null;
        break;
      case 'have_kid':
        if (!(out.costPerYear > 0) && !(out.monthlyCost > 0)) err.costPerYear = 'Enter an amount.';
        out.years = out.years || 18;
        break;
      case 'education_savings':
        if (!has(e, 'mode')) out.mode = 'lump';
        if (out.mode === 'lump' && !(out.amount > 0)) err.amount = 'Enter an amount.';
        if (out.mode === 'school') {
          if (!(out.feesPerYear > 0)) err.feesPerYear = 'Enter an amount.';
          if (!out.endYear || out.endYear < out.year) err.endYear = 'End year must be on or after the start year.';
        }
        if (out.mode === 'university') {
          out.courseYears = out.courseYears || 3;
          if (out.payUpfront && !(out.feesPerYear > 0)) err.feesPerYear = 'Enter an amount.';
        }
        break;
      case 'additional_income':
        out.franked = out.incomeType === 'dividends' ? e.franked !== false : false;
        if (out.endYear && out.endYear < out.year) err.endYear = 'End year must be on or after the start year.';
        break;
      case 'pay_down_debt':
        out.include = Array.isArray(e.include) ? e.include.filter((k) => typeof k === 'string' && /^[\w:-]{1,60}$/.test(k)).slice(0, 30) : [];
        if (!out.include.length) err.include = 'Choose at least one debt.';
        break;
      case 'equity': {
        if (Array.isArray(e.grants)) {
          out.grants = e.grants.slice(0, 10).map((g, gi) => {
            const gg = g && typeof g === 'object' ? g : {};
            const number = Math.round(scalarNumber(gg.number));
            if (!Number.isFinite(number) || number <= 0 || number > 100_000_000) err[`grants.${gi}.number`] = 'Enter how many were granted.';
            if (!isDate(gg.grantDate)) err[`grants.${gi}.grantDate`] = 'Enter the grant date.';
            return {
              type: GRANT_TYPES.includes(gg.type) ? gg.type : 'rsu',
              number: Number.isFinite(number) && number > 0 ? number : 0,
              grantDate: isDate(gg.grantDate) ? gg.grantDate : null,
              vesting: VESTINGS.includes(gg.vesting) ? gg.vesting : 'yearly4',
            };
          });
          if (!out.grants.length) err.grants = 'Add a grant.';
          out.saleDate = isDate(e.saleDate) ? e.saleDate : null;
          out.exerciseDate = isDate(e.exerciseDate) ? e.exerciseDate : null;
          if (!out.saleDate) err.saleDate = 'Enter the sale date.';
          else out.year = Number(out.saleDate.slice(0, 4));
          if (!(out.sharesToSell > 0)) err.sharesToSell = 'Enter how many shares to sell.';
          if (!(out.salePrice > 0)) err.salePrice = 'Enter an expected price.';
        } else if (!(out.amount > 0)) err.amount = 'Enter an amount.';
        break;
      }
      case 'custom':
        if (!e.direction) out.direction = 'expense';
        out.taxable = out.direction === 'income' ? e.taxable !== false : false;
        if (!out.frequency) delete out.frequency;
        if (!(out.amount > 0)) err.amount = 'Enter an amount.';
        if (out.endYear && out.endYear < out.year) err.endYear = 'End year must be on or after the start year.';
        break;
      case 'windfall':
        if (!e.windfallType) out.windfallType = 'inheritance';
        break;
      default:
    }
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

/**
 * Live balances for the engine from the shared asset summary (db/assets.js
 * getAssetSummary — the same numbers as the net-worth page) with debts split
 * by kind for the liabilities table. Amounts typed in Financial health count
 * where no account holds them (`debts` already lists the typed ones).
 */
function balancesFromRecords({ summary = {}, debts = [] } = {}) {
  const b = {
    cash: n(summary.cashTotal), investments: n(summary.investmentsTotal), super: n(summary.superTotal),
    property: n(summary.propertyTotal), other: n(summary.otherAssetsTotal),
    mortgage: n(summary.propertyMortgageTotal), loans: 0, creditCards: 0, hecs: 0, otherDebts: 0,
  };
  const typed = summary.typed || {};
  b.cash += n(typed.cash);
  b.investments += n(typed.investments);
  b.super += n(typed.super);
  b.property += n(typed.home);
  let split = 0;
  for (const d of debts.filter(counted)) {
    const bal = Math.max(0, n(d.balance));
    b[debtBucket(d.kind, d.label)] += bal;
    split += bal;
  }
  // Keep the debts total identical to the summary (e.g. canonical totals).
  const rest = n(summary.debtsTotal) + n(summary.typedHecsTotal) + n(typed.homeLoan) + n(typed.debt) - split;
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
    nonConcessional: 0,
    portfolioGrowthPct: null,
    inflationPct: null,
    realDollars: true,
    privateHospitalCover: true,
    dependantsDob: [],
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
  debts.filter(counted).forEach((d, i) => out.push({
    key: `debt-${d.id != null ? d.id : i}`, label: d.label || 'Debt', kind: debtBucket(d.kind, d.label), balance: n(d.balance),
    interestRate: n(d.interest_rate) || null, minMonthly: n(d.min_payment) || null,
  }));
  (accounts.properties || []).filter(counted).forEach((p, i) => {
    if (n(p.mortgage_balance) > 0) out.push({ key: `property-${p.id != null ? p.id : i}`, label: `${p.label || 'Property'} mortgage`, kind: 'mortgage', balance: n(p.mortgage_balance), interestRate: n(p.mortgage_rate || p.interest_rate) || null, minMonthly: null });
  });
  return out;
}

/** Debts one by one for the engine's Pay down debt plan (rates as decimals). */
function engineDebts(records) {
  return liabilityList(records).map((l) => ({ key: l.key, label: l.label, kind: l.kind, balance: l.balance, rate: l.interestRate != null ? l.interestRate / 100 : null, minMonthly: l.minMonthly }));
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
      hecsIndexation: ctx.hecs ? ctx.hecs.indexationRate : null,
    },
    assumptions: {
      inflation: ctx.forecast.assumptions.inflation, nominalReturns: ctx.forecast.assumptions.nominalReturns,
      monteCarloRuns: ctx.forecast.assumptions.monteCarloRuns,
    },
    childCostPerYear: ctx.forecast.childCostPerYear,
    stampDutyOffices: Object.fromEntries(Object.entries((ctx.forecast.stampDuty || {}).states || {}).map(([k, v]) => [k, v.label])),
    stateRevenueOffices: ctx.forecast.stateRevenueOffices,
  };
}

/** Engine input for a scenario against the user's live records. */
function engineInput(records, settings, events, { asOf } = {}) {
  return {
    asOf,
    age: currentAge(settings, records.profile, asOf),
    balances: balancesFromRecords(records),
    debts: engineDebts(records),
    settings,
    events,
  };
}

module.exports = {
  STATES, LIFESTYLES, MAX_EVENTS, MAX_SCENARIOS,
  ageOn, validateSettings, validateEvents, balancesFromRecords, defaultSettings, accountGroups, liabilityList,
  currentAge, buildSetup, engineInput, debtBucket, engineDebts, FREQUENCIES,
};
