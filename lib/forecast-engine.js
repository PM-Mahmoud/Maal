'use strict';
// lib/forecast-engine.js — the Forecast projection (HEL-150/151/152).
//
// PURE and DETERMINISTIC: no I/O, no Date.now(), no Math.random(). Every
// number the Forecast page shows (net worth by age, cash flow, Age Pension,
// milestones, success %) comes from here, so the AI summary can only ever
// describe figures this module produced.
//
// Model (documented in docs/redesign/forecast.md):
// - Annual steps from today to the planning age. Everything is in TODAY'S
//   DOLLARS: nominal assumptions are converted to real rates, so tax brackets,
//   the Age Pension and ASFA standards (all indexed) stay comparable.
// - Working years: salary grows at the real income-growth rate; employer super
//   at the Super Guarantee rate and voluntary concessional contributions (capped
//   at the remaining concessional cap) go to super less 15% contributions tax;
//   take-home pay = taxable income less income tax, Medicare and HELP repayments
//   (lib/au-constants.js). Income tax applies the standard deduction where the
//   FY has one (from 2026-27; all salary treated as labour income, no other
//   covered claims). HELP repayment income starts from taxable income, so the
//   deduction is not added back (reportable super is).
// - Retirement: spending switches to the chosen lifestyle; the Age Pension is
//   means-tested (assets and deemed-income tests, lower result applies) from
//   the qualifying age. The Work Bonus ($300 a fortnight of employment income
//   is not assessed) applies at its steady-state yearly amount; the banked
//   balance is not modelled.
// - Surpluses fill a cash buffer, then investments. Shortfalls draw on cash,
//   then investments, then super once it can be accessed (preservation age and
//   retired, or the unrestricted-access age). If everything liquid is spent the
//   shortfall shows as negative cash, which later surpluses repay first.
// - Super phases: once retired and able to access super, up to the transfer
//   balance cap (opening balance) moves into the tax-free retirement phase
//   (0% earnings tax); any excess stays in accumulation (earnings taxed at the
//   accumulation rate, as does super held by someone aged 65+ who is still
//   working). At least the age-based minimum drawdown is paid from the
//   retirement-phase balance each year; any amount beyond spending needs goes
//   to the cash buffer, then investments. Shortfalls draw on the retirement-
//   phase balance first, then accumulation.
// - Existing loan repayments are assumed to already sit inside monthly
//   expenses while working. Each debt runs down at the member's own rate and
//   minimum repayment (or an assumed rate and term), and its repayment leaves
//   expenses once it is cleared. Repayments still owed in retirement are paid on
//   top of the retirement spending, unless that is "same as today".
// - Success % = share of seeded Monte Carlo market paths (correlated log-normal
//   real returns on investments and super) where savings never run out before
//   the planning age and the legacy target, if any, is met.

const { getConstants, computeIncomeTax, computeHecsRepayment, standardDeduction, CONSTANT_SETS } = require('./au-constants');
const { estimateStampDuty } = require('./stamp-duty');
const debtPaydown = require('./debt-paydown');
const { computeMls } = require('../shared/private-health.cjs');

const EVENT_TYPES = ['buy_home', 'sell_home', 'have_kid', 'education_savings', 'windfall', 'additional_income', 'pay_down_debt', 'equity', 'custom'];
const PER_YEAR = { one_off: 1, weekly: 52, fortnightly: 26, monthly: 12, yearly: 1 };

// ─── Constants ───────────────────────────────────────────────────────────────

/** The FY set in force on `date` plus its forecast block (newest set that has one). */
function forecastContext(date) {
  const c = getConstants(date);
  let forecast = c.forecast;
  if (!forecast) {
    const withForecast = Object.values(CONSTANT_SETS).filter((s) => s.forecast)
      .sort((a, b) => String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)));
    forecast = withForecast[0] && withForecast[0].forecast;
  }
  if (!forecast) throw new Error('Forecast constants are missing from shared/au-constants.json');
  return { date, fy: c.fy, super: c.super, mls: c.mlsSinglesTiers || [], privateHealth: c.privateHealth, hecs: c.hecs, cgt: c.cgt, forecast };
}

/**
 * The context with the member's own assumptions from Customise data: portfolio
 * growth (nominal, investments and super) and inflation. Missing = defaults.
 */
function withAssumptions(ctx, settings = {}) {
  const A = ctx.forecast.assumptions;
  const growth = Number(settings.portfolioGrowthPct);
  const infl = Number(settings.inflationPct);
  const hasGrowth = settings.portfolioGrowthPct != null && Number.isFinite(growth);
  const hasInfl = settings.inflationPct != null && Number.isFinite(infl);
  if (!hasGrowth && !hasInfl) return ctx;
  const assumptions = {
    ...A,
    inflation: hasInfl ? clamp(infl / 100, 0, 0.1) : A.inflation,
    nominalReturns: hasGrowth ? { ...A.nominalReturns, investments: clamp(growth / 100, -0.05, 0.15), super: clamp(growth / 100, -0.05, 0.15) } : A.nominalReturns,
  };
  return { ...ctx, forecast: { ...ctx.forecast, assumptions } };
}

// ─── Small helpers ───────────────────────────────────────────────────────────

const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const pos = (v) => Math.max(0, num(v));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v) => Math.round(v);
const real = (nominal, inflation) => (1 + nominal) / (1 + inflation) - 1;

/** Monthly principal-and-interest repayment. */
function monthlyRepayment(principal, annualRate, years) {
  const n = Math.max(1, Math.round(years * 12));
  const r = annualRate / 12;
  if (principal <= 0) return 0;
  if (r <= 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}

/** Nominal balance after `months` repayments. */
function balanceAfter(principal, annualRate, years, months) {
  const n = Math.max(1, Math.round(years * 12));
  if (months >= n) return 0;
  const r = annualRate / 12;
  if (r <= 0) return Math.max(0, principal - (principal / n) * months);
  const p = monthlyRepayment(principal, annualRate, years);
  return Math.max(0, principal * (1 + r) ** months - (p * ((1 + r) ** months - 1)) / r);
}

/** mulberry32 seeded PRNG (same algorithm as lib/calc/monteCarlo.js). */
function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalPair(rand) {
  const u1 = Math.max(rand(), 1e-12);
  const u2 = rand();
  const r = Math.sqrt(-2 * Math.log(u1));
  return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)];
}

// ─── Lifestyle (retirement spending) ─────────────────────────────────────────

/**
 * Monthly retirement spending options in today's dollars: Frugal = ASFA modest,
 * Reasonable = ASFA comfortable (recommended), Same as today = current
 * expenses, Lavish = comfortable × the configured multiple.
 */
function lifestyleOptions({ partner, monthlyExpenses }, ctx) {
  const a = ctx.forecast.asfaRetirementStandard;
  const modest = partner ? a.modestCouple : a.modestSingle;
  const comfortable = partner ? a.comfortableCouple : a.comfortableSingle;
  return {
    frugal: round(modest / 12),
    reasonable: round(comfortable / 12),
    same: round(pos(monthlyExpenses)),
    lavish: round((comfortable * ctx.forecast.lifestyle.lavishMultipleOfComfortable) / 12),
  };
}

function retirementSpendMonthly(settings, ctx) {
  if (settings.lifestyle === 'custom') return pos(settings.retirementSpendMonthly);
  const opts = lifestyleOptions(settings, ctx);
  return opts[settings.lifestyle] ?? opts.reasonable;
}

// ─── Age Pension ─────────────────────────────────────────────────────────────

/**
 * Annual Age Pension (today's dollars) for a single person or a couple
 * (combined), under the assets test and the income test with deeming; the test
 * giving the lower rate applies. The family home is exempt. `employment` is
 * annual employment income; the Work Bonus (if the FY's forecast block has one)
 * removes `fortnightly` x 26 a year of it from the income test (steady state).
 */
function agePensionAnnual({ partner, homeowner, financialAssets, otherAssets = 0, employment = 0 }, ctx) {
  const ap = ctx.forecast.agePension;
  const max = partner ? ap.maxFortnightlyCoupleCombined : ap.maxFortnightlySingle;
  const at = ap.assetsTest;
  const threshold = partner ? (homeowner ? at.coupleHomeowner : at.coupleNonHomeowner)
    : (homeowner ? at.singleHomeowner : at.singleNonHomeowner);
  const assessable = pos(financialAssets) + pos(otherAssets);
  const assetsReduction = (Math.max(0, assessable - threshold) / 1000) * at.taperPerFortnightPer1000;
  const d = ap.deeming;
  const dThreshold = partner ? d.thresholdCouple : d.thresholdSingle;
  const fin = pos(financialAssets);
  const deemed = Math.min(fin, dThreshold) * d.lowerRate + Math.max(0, fin - dThreshold) * d.upperRate;
  const wb = ap.workBonus;
  const assessableEmployment = wb ? Math.max(0, pos(employment) - wb.fortnightly * 26) : pos(employment);
  const fortnightlyIncome = (deemed + assessableEmployment) / 26;
  const freeArea = partner ? ap.incomeTest.freeAreaCoupleFortnightly : ap.incomeTest.freeAreaSingleFortnightly;
  const incomeReduction = Math.max(0, fortnightlyIncome - freeArea) * ap.incomeTest.taperRate;
  const fortnightly = Math.max(0, max - Math.max(assetsReduction, incomeReduction));
  return round(fortnightly * 26);
}

// ─── Input normalisation ─────────────────────────────────────────────────────

/**
 * Engine inputs from validated scenario settings + live balances.
 * @param {object} p
 * @param {string} p.asOf YYYY-MM-DD
 * @param {number} p.age current age (whole years)
 * @param {object} p.balances { cash, investments, super, property, other, mortgage, loans, creditCards, hecs, otherDebts }
 * @param {object} p.settings scenario settings (lib/forecast-scenario.js)
 * @param {Array}  p.events scenario events
 */
function normaliseInputs({ asOf, age, balances = {}, settings = {}, events = [], debts = [] }, ctx) {
  const b = balances;
  const s = settings;
  const startAge = clamp(Math.floor(num(age, 30)), 18, 99);
  const lifeExpectancy = clamp(Math.round(num(s.lifeExpectancy, ctx.forecast.lifeExpectancy.defaultPlanningAge)), startAge + 1, 110);
  const inp = {
    asOf,
    startYear: Number(String(asOf).slice(0, 4)),
    age: startAge,
    partner: !!s.partner,
    partnerIncome: s.partner ? pos(s.partnerIncome) : 0,
    dependants: clamp(Math.round(num(s.dependants)), 0, 12),
    balances: {
      cash: num(b.cash), investments: pos(b.investments), super: pos(b.super), property: pos(b.property), other: pos(b.other),
      mortgage: pos(b.mortgage), loans: pos(b.loans), creditCards: pos(b.creditCards), hecs: pos(b.hecs), otherDebts: pos(b.otherDebts),
    },
    annualIncome: pos(s.annualIncome),
    incomeGrowth: clamp(num(s.incomeGrowthPct, 3) / 100, -0.1, 0.2),
    additionalIncome: pos(s.additionalIncome),
    monthlyExpenses: pos(s.monthlyExpenses),
    retire: s.retire !== false,
    retirementAge: clamp(Math.round(num(s.retirementAge, 67)), startAge, 85),
    retirementSpendMonthly: retirementSpendMonthly({ ...s, monthlyExpenses: pos(s.monthlyExpenses) }, ctx),
    // "Same as today" keeps today's living costs, plus any repayments still owed.
    retirementSameAsToday: s.lifestyle === 'same',
    voluntaryConcessional: pos(s.voluntaryConcessional),
    nonConcessional: pos(s.nonConcessional),
    privateHospitalCover: s.privateHospitalCover !== false,
    state: s.state || null,
    realDollars: s.realDollars !== false,
    lifeExpectancy,
    legacy: s.legacy ? pos(s.legacyAmount) : 0,
    // Existing debts one by one (for the Pay down debt event).
    debts: Array.isArray(debts) ? debts : [],
  };
  // What a finished event did is already in today's balances, so only the rest are projected.
  const known = (Array.isArray(events) ? events : []).filter((e) => e && EVENT_TYPES.includes(e.type));
  inp.events = known.filter((e) => e.enabled !== false && !eventFinished(e, inp));
  inp.pastEvents = known.filter((e) => eventFinished(e, inp));
  inp.existingDebts = existingDebts(inp, ctx);
  return inp;
}

const DEBT_KINDS = ['mortgage', 'loans', 'creditCards', 'otherDebts'];

/**
 * The member's existing debts (not HECS-HELP) with their minimum repayments,
 * paid down without any extra. Balances not covered by a record (or all of
 * them, when no records are passed) run on the assumed rate and term.
 * @returns {{ debts, repayments: number, years: Array }} repayments = the yearly
 * repayments taken to sit inside monthly expenses (`usual` in prepareDebts).
 * Real repayments are never below that, so today's spending always covers the
 * expenses entered, and a dearer debt costs more.
 */
function existingDebts(inp, ctx) {
  const A = ctx.forecast.assumptions;
  const records = inp.debts.filter((d) => d.kind !== 'hecs');
  const rest = DEBT_KINDS.map((kind) => ({
    key: `rest:${kind}`, kind, balance: inp.balances[kind] - records.filter((d) => (d.kind || 'otherDebts') === kind).reduce((s, d) => s + pos(d.balance), 0),
  })).filter((d) => d.balance >= 1);
  const terms = debtTerms(A);
  const all = [...records, ...rest];
  const debts = debtPaydown.prepareDebts(all, terms);
  const years = debts.length ? debtPaydown.schedule({ debts, maxMonths: (inp.lifeExpectancy - inp.age) * 12 }).years : [];
  return { debts, repayments: debts.reduce((s, d) => s + d.usual * 12, 0), years };
}

const debtTerms = (A) => ({
  mortgageYears: A.existingMortgageYears, otherYears: A.otherDebtYears,
  defaultRates: { mortgage: A.existingMortgageRate, loans: A.otherDebtRate, creditCards: A.otherDebtRate, otherDebts: A.otherDebtRate },
});

// ─── Events → per-year effects ───────────────────────────────────────────────

const yearIndex = (inp, year) => Math.max(1, Math.round(num(year, inp.startYear + 1)) - inp.startYear);
/** Has the event started in an earlier calendar year than the forecast? */
const startedBefore = (inp, e) => num(e.year, inp.startYear + 1) < inp.startYear;
/**
 * Last year index of an event that runs for `span` calendar years. One that has
 * already started keeps the years it has left, this one included.
 */
const spanEnd = (inp, e, t0, span) => (startedBefore(inp, e) ? num(e.year) + span - inp.startYear : t0 + span - 1);
const kidYears = (e) => clamp(Math.round(num(e.years, 18)), 1, 30);
const courseYears = (e) => clamp(Math.round(num(e.courseYears, 3)), 1, 8);
const repeatYears = (e) => clamp(Math.round(num(e.repeatYears, 1)), 1, 80);

/**
 * Did the event end before the forecast starts? One-off events end in their own
 * year. Shares end on the sale date. Events with no end date never finish.
 */
function eventFinished(e, inp) {
  if (e.type === 'equity' && Array.isArray(e.grants)) return !!e.saleDate && String(e.saleDate) < String(inp.asOf);
  const year = num(e.year, inp.startYear + 1);
  let end = year;
  if (e.type === 'pay_down_debt') end = Infinity;
  else if (e.type === 'have_kid') end = year + kidYears(e) - 1;
  else if (e.type === 'education_savings') {
    if (e.mode === 'school') end = num(e.endYear) || year;
    else if (e.mode === 'university') end = year + courseYears(e) - 1;
  } else if (e.type === 'custom' && !e.frequency) end = year + repeatYears(e) - 1;
  else if ((e.type === 'additional_income' || e.type === 'custom') && e.frequency !== 'one_off') end = num(e.endYear) || Infinity;
  return end < inp.startYear;
}

const yearOf = (iso, fallback) => { const y = Number(String(iso || '').slice(0, 4)); return Number.isInteger(y) && y > 1900 ? y : fallback; };

const VESTING = { yearly3: { every: 12, parts: 3 }, yearly4: { every: 12, parts: 4 }, quarterly4: { every: 3, parts: 16 }, all: { every: 12, parts: 1 } };

/** Units of an employee share grant vested on a date (YYYY-MM-DD). */
function vestedUnits(grant, onDate) {
  const total = Math.max(0, Math.floor(num(grant && grant.number)));
  const g = String((grant && grant.grantDate) || '');
  if (!total || !/^\d{4}-\d{2}-\d{2}$/.test(g) || !/^\d{4}-\d{2}-\d{2}$/.test(String(onDate))) return 0;
  const [gy, gm, gd] = g.split('-').map(Number);
  const [y, m, d] = String(onDate).split('-').map(Number);
  let months = (y - gy) * 12 + (m - gm);
  if (d < gd) months -= 1;
  const v = VESTING[grant.vesting] || VESTING.yearly4;
  const done = clamp(Math.floor(Math.max(0, months) / v.every), 0, v.parts);
  return Math.floor((total * done) / v.parts);
}

/** Shares sold, gain and exercise cost for an Employee shares event at its sale date. */
function equitySale(e) {
  const saleDate = String(e.saleDate || '');
  const price = pos(e.salePrice);
  let left = Math.max(0, Math.floor(num(e.sharesToSell)));
  let proceeds = 0;
  let cost = 0;
  let vested = 0;
  for (const g of Array.isArray(e.grants) ? e.grants : []) {
    const units = vestedUnits(g, saleDate);
    vested += units;
    const sell = Math.min(left, units);
    left -= sell;
    proceeds += sell * price;
    if (g.type === 'options') cost += sell * pos(e.exercisePrice);
  }
  const sold = Math.max(0, Math.floor(num(e.sharesToSell)) - left);
  return { sold, vested, proceeds, cost, gain: Math.max(0, proceeds - cost) };
}

/** Yearly amount of a recurring event: amount × payments per year (one-off = once). */
const perYear = (e) => pos(e.amount) * (PER_YEAR[e.frequency] || 1);

/** Pre-computes event effects by year index (1..N) and the per-event details forms show. */
function eventSchedule(inp, ctx) {
  const N = inp.lifeExpectancy - inp.age;
  const A = ctx.forecast.assumptions;
  const infl = A.inflation;
  const blank = () => ({ expenses: 0, taxable: 0, untaxedIn: 0, lumpOut: 0, toInvest: 0, toSuper: 0, toCash: 0, buyHome: [], sellHome: [] });
  const years = Array.from({ length: N + 1 }, blank);
  const loans = []; // event mortgages: { start, principal, rate, term, eventId }
  const details = {};
  const inRange = (t) => t >= 1 && t <= N;
  // Education fees grow faster than general prices: real growth above inflation.
  const eduReal = real(num(ctx.forecast.educationCostGrowth, infl), infl);
  for (const e of inp.events) {
    const t0 = yearIndex(inp, e.year);
    switch (e.type) {
      case 'buy_home': {
        if (!inRange(t0)) break;
        const price = pos(e.price);
        const loan = e.paymentType === 'loan';
        const deposit = loan ? price * clamp(num(e.depositPct, 20) / 100, 0, 1) : price;
        const state = e.region || inp.state;
        const duty = pos(e.purchaseCosts) > 0 ? null
          : estimateStampDuty({ state, price, firstHomeBuyer: !!e.firstHomeBuyer, table: ctx.forecast.stampDuty });
        const stampDuty = duty ? duty.duty : pos(e.purchaseCosts);
        const upfront = deposit + stampDuty;
        years[t0].lumpOut += upfront;
        const explicitCosts = pos(e.councilRates) + pos(e.homeInsurance);
        // Costs run, and rent stops, from the purchase until the home is sold.
        years[t0].buyHome.push({ id: e.id, price, upfront, yearlyCosts: explicitCosts, rentSaved: e.payingRent ? pos(e.currentRent) * 12 : 0 });
        const principal = loan ? price - deposit : 0;
        const rate = clamp(num(e.interestRate, 6) / 100, 0, 0.3);
        const term = clamp(num(e.loanTermYears, 30), 1, 40);
        if (principal > 0) loans.push({ start: t0, principal, rate, term, eventId: e.id });
        details[e.id] = {
          type: 'buy_home', deposit: round(deposit), stampDuty: round(stampDuty), stampDutyEstimated: !!duty,
          stampDutyRelief: duty ? duty.relief : null, firstHomeText: duty ? duty.firstHomeText : null, office: duty ? duty.office : null,
          state: duty ? duty.state : (state || null), upfront: round(upfront), loanAmount: round(principal),
          monthlyRepayment: principal > 0 ? round(monthlyRepayment(principal, rate, term)) : 0,
          lmiLikely: loan && deposit < price * A.lmiDepositThresholdPct,
        };
        break;
      }
      case 'sell_home':
        if (inRange(t0)) {
          years[t0].sellHome.push({
            // A home bought in an earlier year is one of the member's own properties by now.
            id: e.id, property: inp.pastEvents.some((x) => x.type === 'buy_home' && x.id === e.property) ? 'existing' : e.property || null, price: e.price != null && e.price !== '' ? pos(e.price) : null,
            costPct: e.sellingCostPct != null && e.sellingCostPct !== '' ? clamp(num(e.sellingCostPct) / 100, 0, 0.2) : num(A.sellingCostPctDefault, A.homeSellingCostPct),
            mainResidence: e.mainResidence !== false, payOffLoan: e.payOffLoan !== false,
          });
        }
        break;
      case 'have_kid': {
        const last = spanEnd(inp, e, t0, kidYears(e));
        const yearly = e.costPerYear != null && e.costPerYear !== '' ? pos(e.costPerYear) : pos(e.monthlyCost) * 12;
        for (let t = t0; t <= Math.min(last, N); t++) years[t].expenses += yearly;
        break;
      }
      case 'education_savings': {
        if (e.mode === 'school') {
          const end = e.endYear ? yearIndex(inp, e.endYear) : t0;
          for (let t = t0; t <= Math.min(end, N); t++) years[t].expenses += pos(e.feesPerYear) * (1 + eduReal) ** t;
        } else if (e.mode === 'university') {
          // Fees deferred with HECS-HELP are the student's loan, not the family's cost.
          if (e.payUpfront) {
            const last = spanEnd(inp, e, t0, courseYears(e));
            for (let t = t0; t <= Math.min(last, N); t++) years[t].expenses += pos(e.feesPerYear) * (1 + eduReal) ** t;
          }
        } else if (inRange(t0)) years[t0].lumpOut += pos(e.amount);
        break;
      }
      case 'windfall':
        if (!inRange(t0)) break;
        if (e.windfallType === 'bonus') years[t0].taxable += pos(e.amount);
        else if (e.destination === 'super') years[t0].toSuper += pos(e.amount);
        else if (e.destination === 'cash') years[t0].toCash += pos(e.amount);
        else years[t0].toInvest += pos(e.amount);
        break;
      case 'additional_income': {
        const oneOff = e.frequency === 'one_off';
        const end = oneOff ? t0 : e.endYear ? yearIndex(inp, e.endYear) : N;
        // Fully franked dividends: the franking credit is grossed up into
        // taxable income and then offsets the tax (30% company rate).
        const gross = e.incomeType === 'dividends' && e.franked !== false ? perYear(e) / 0.7 : perYear(e);
        for (let t = t0; t <= Math.min(end, N); t++) years[t].taxable += gross;
        break;
      }
      case 'equity': {
        if (Array.isArray(e.grants)) {
          const saleYear = yearOf(e.saleDate, null);
          // Like every event, a sale later this year counts in the first forecast year.
          const t = saleYear == null ? null : yearIndex(inp, saleYear);
          const sale = equitySale(e);
          // Taxed at the deferred taxing point, modelled as the sale year at the marginal rate.
          if (t != null && inRange(t)) years[t].taxable += sale.gain;
          details[e.id] = { type: 'equity', sold: sale.sold, vested: sale.vested, proceeds: round(sale.proceeds), exerciseCost: round(sale.cost), gain: round(sale.gain) };
        } else if (inRange(t0)) {
          // Older events: shares taxed as income when they vest, then held as investments.
          years[t0].taxable += pos(e.amount); years[t0].toInvest += pos(e.amount); years[t0].lumpOut += pos(e.amount);
        }
        break;
      }
      case 'custom': {
        let first = t0;
        let last;
        if (e.frequency) last = e.frequency === 'one_off' ? t0 : e.endYear ? yearIndex(inp, e.endYear) : N;
        else last = spanEnd(inp, e, t0, repeatYears(e));
        const amount = e.frequency ? perYear(e) : pos(e.amount);
        for (let t = first; t <= Math.min(last, N); t++) {
          if (e.direction === 'income') { if (e.taxable === false) years[t].untaxedIn += amount; else if (e.frequency) years[t].taxable += amount; else years[t].untaxedIn += amount; }
          else years[t].expenses += amount;
        }
        break;
      }
      default:
    }
  }
  return { years, loans, infl, details };
}

/**
 * The Pay down debt plan for the first enabled event (one plan per scenario),
 * with HECS-HELP compulsory repayments from the projected salary.
 */
function debtPlanFor(inp, ctx) {
  const e = inp.events.find((x) => x.type === 'pay_down_debt');
  if (!e || !inp.debts.length) return null;
  const A = ctx.forecast.assumptions;
  // Every existing debt, plus HECS-HELP, so balances the records don't cover keep running too.
  const debts = [...inp.existingDebts.debts, ...debtPaydown.prepareDebts(inp.debts.filter((d) => d.kind === 'hecs'), debtTerms(A))];
  const include = (Array.isArray(e.include) ? e.include : debts.map((d) => d.key)).filter((k) => debts.some((d) => d.key === k));
  const sched = eventSchedule(inp, ctx);
  // The plan works in nominal dollars; the yearly projection works in today's
  // dollars against today's thresholds. Assess the compulsory repayment the
  // same way as the projection (repaymentIncomeAt, in today's dollars) and
  // convert it back, so the plan never credits a repayment the projection
  // did not charge.
  const plan = debtPaydown.paydownPlan({
    debts, extraMonthly: pos(e.extraMonthly), startYear: num(e.year, inp.startYear), strategy: e.strategy, include,
    asOf: inp.asOf, hecsIndexation: num(ctx.hecs && ctx.hecs.indexationRate, A.inflation),
    hecsRepayment: (t, bal) => {
      const defl = (1 + A.inflation) ** t;
      return computeHecsRepayment(repaymentIncomeAt(inp, ctx, sched, t), bal / defl, ctx.date).annualRepayment * defl;
    },
  });
  return { eventId: e.id, plan, debts, includeKeys: include };
}

/**
 * Pay, other taxable income and the standard deduction for year t, in today's
 * dollars. The standard deduction is for work expenses, so it is capped at
 * labour income (pay less salary sacrifice), never at rent or other income.
 */
function incomeAt(inp, ctx, sched, t) {
  const A = ctx.forecast.assumptions;
  const working = !inp.retire || inp.age + t <= inp.retirementAge;
  const salary = working ? inp.annualIncome * (1 + real(inp.incomeGrowth, A.inflation)) ** (t - 1) : 0;
  const extra = (working ? inp.additionalIncome : 0) + ((sched.years[t] && sched.years[t].taxable) || 0);
  const sg = salary * ctx.super.sgRate;
  const capRoom = Math.max(0, ctx.super.concessionalCap - sg);
  const voluntary = working ? Math.min(inp.voluntaryConcessional, capRoom, salary) : 0;
  const deduction = standardDeduction(Math.max(0, salary - voluntary), ctx.date);
  return { working, salary, extra, sg, voluntary, deduction };
}

/** HECS-HELP repayment income for year t before capital gains, in today's dollars. */
function repaymentIncomeAt(inp, ctx, sched, t) {
  const { salary, extra, deduction } = incomeAt(inp, ctx, sched, t);
  // Taxable income + reportable super contributions; salary sacrifice is added back.
  return Math.max(0, salary + extra - deduction);
}

// ─── One path ────────────────────────────────────────────────────────────────

/** Minimum yearly super pension payment rate at an age (account-based pension). */
function minDrawdownRate(age, ctx) {
  const table = ctx.forecast.superMinDrawdown || [];
  let rate = 0;
  for (const [from, r] of table) if (age >= from) rate = r;
  return rate;
}

/**
 * Medicare levy surcharge without private hospital cover, from the shared MLS
 * engine (shared/private-health.mjs) so the forecast, score and checks agree.
 * A couple's tier is set by combined income; each person pays on their own.
 */
// Family thresholds apply to couples and to single parents with dependent
// children (ATO). The forecast holds one dependants count for the whole run.
function medicareLevySurcharge(income, partner, ctx, partnerIncome = 0, dependants = 0) {
  const set = { fy: ctx.fy, mlsSinglesTiers: ctx.mls || [], privateHealth: ctx.privateHealth };
  if (!set.mlsSinglesTiers.length) return 0;
  const family = Boolean(partner) || dependants > 0;
  return computeMls({ income, partnerIncome: partner ? partnerIncome : 0, family, dependentChildren: dependants }, set).surcharge;
}

/**
 * Runs one path. `returnsAt(t)` → { investments, super } real returns for year t.
 * Returns year rows (index 0 = today) plus notes the event forms show.
 */
function simulatePath(inp, ctx, returnsAt) {
  const A = ctx.forecast.assumptions;
  const infl = A.inflation;
  const rCash = real(A.nominalReturns.cash, infl);
  const rProperty = real(A.nominalReturns.property, infl);
  const contribTax = ctx.forecast.super.contributionsTaxRate;
  const earningsTax = ctx.super.earningsRateInAccumulation;
  const preservationAge = ctx.super.preservationAgeDefault;
  const unrestrictedAge = ctx.forecast.super.unrestrictedAccessAge;
  const apAge = ctx.forecast.agePension.qualifyingAge;
  const realGrowth = real(inp.incomeGrowth, infl);
  const N = inp.lifeExpectancy - inp.age;
  const sched = eventSchedule(inp, ctx);
  const debtPlan = inp.debtPlan || null;
  const planHasHecs = !!debtPlan && debtPlan.debts.some((d) => d.kind === 'hecs');
  const debtList = debtPlan ? debtPlan.debts : inp.existingDebts.debts;
  const debtYears = debtPlan ? debtPlan.plan.schedule.years : inp.existingDebts.years;
  // Repayments that already sit inside monthly expenses (never more than the
  // expenses entered); the rest of the expenses is living costs.
  const repaymentsNow = inp.existingDebts.repayments;
  const repaymentsInExpenses = Math.min(repaymentsNow, inp.monthlyExpenses * 12);
  const cgtReformYear = Number(String((ctx.cgt && ctx.cgt.reform && ctx.cgt.reform.appliesFrom) || '2027-07-01').slice(0, 4)) + 1;

  const b = { ...inp.balances };
  // The existing home (from the member's records) and homes bought through
  // events. Bought homes carry ownership costs (rates, insurance, upkeep); an
  // existing home's costs already sit inside monthly expenses.
  let homeValue = b.property;
  const homeCostBase = b.property;
  let existingMortgageCleared = false;
  const bought = [];
  const eventLoans = sched.loans.map((l) => ({ ...l, cleared: false, balance: 0 }));
  const notes = {};

  // Balance in the tax-free retirement phase (part of b.super; the rest is accumulation).
  let superPension = 0;
  let pensionStarted = false;

  const rows = [rowFor(0, inp, b, homeValue, { income: 0, agePension: 0, expenses: 0, net: 0, superContributions: 0, drawdown: 0, superDrawn: 0, tax: 0 }, false, 0)];
  let depletedAt = null;

  for (let t = 1; t <= N; t++) {
    const age = inp.age + t;
    const ev = sched.years[t];
    const working = !inp.retire || age <= inp.retirementAge;
    const deflate = (1 + infl) ** t;

    // Opening growth on last year's balances (flows land at year end).
    const r = returnsAt(t);
    const superAccessible = (!working && age >= preservationAge) || age >= unrestrictedAge;
    // Retirement phase starts once retired with access to super: up to the
    // transfer balance cap (opening balance) moves across; the excess stays in
    // accumulation.
    const inPension = !working && superAccessible;
    if (inPension && !pensionStarted) {
      pensionStarted = true;
      superPension = Math.min(b.super, ctx.super.transferBalanceCap);
    }
    const minDraw = pensionStarted && inPension ? minDrawdownRate(age, ctx) * superPension : 0;
    // Accumulation-phase earnings are taxed at 15% (including for anyone aged
    // 65+ who is still working: no pension phase yet); retirement phase at 0%.
    const grossNominal = (1 + r.super) * (1 + infl) - 1;
    const rTaxed = real(grossNominal > 0 ? grossNominal * (1 - earningsTax) : grossNominal, infl);
    if (b.cash > 0) b.cash *= 1 + rCash;
    b.investments *= 1 + r.investments;
    const accumulation = Math.max(0, b.super - superPension);
    superPension *= 1 + r.super;
    b.super = superPension + accumulation * (1 + rTaxed);
    homeValue *= 1 + rProperty;
    for (const h of bought) if (!h.sold) h.value *= 1 + rProperty;
    // Other assets are held flat in real terms.

    // Sales happen before purchases in the same year.
    let capitalGain = 0;
    for (const sale of ev.sellHome) {
      const target = sale.property && sale.property !== 'existing' ? bought.find((h) => h.id === sale.property && !h.sold) : null;
      const existing = !target && (sale.property === 'existing' || !sale.property) && homeValue > 0;
      const fallback = !target && !existing && !sale.property ? bought.find((h) => !h.sold) : null;
      const home = target || fallback;
      if (!home && !existing) { notes[sale.id] = { type: 'sell_home', year: inp.startYear + t, notSold: true }; continue; }
      const value = existing ? homeValue : home.value;
      const gross = sale.price != null ? sale.price : value;
      const afterCosts = gross * (1 - sale.costPct);
      let debt = 0;
      if (sale.payOffLoan) {
        if (existing) { debt += b.mortgage; existingMortgageCleared = true; b.mortgage = 0; }
        else for (const l of eventLoans) if (l.eventId === home.id && !l.cleared) { debt += l.balance || 0; l.cleared = true; l.balance = 0; }
      }
      const gain = sale.mainResidence ? 0 : Math.max(0, afterCosts - (existing ? homeCostBase : home.price));
      capitalGain += gain;
      if (existing) homeValue = 0; else home.sold = true;
      const net = afterCosts - debt;
      if (net >= 0) b.investments += net; else b.cash += net;
      notes[sale.id] = { type: 'sell_home', year: inp.startYear + t, salePrice: round(gross), sellingCosts: round(gross - afterCosts), loanRepaid: round(debt), capitalGain: round(gain), proceeds: round(net) };
    }
    for (const h of ev.buyHome) bought.push({ id: h.id, price: h.price, value: h.price, yearlyCosts: h.yearlyCosts, rentSaved: h.rentSaved, sold: false });
    const homeowner = homeValue > 0 || bought.some((h) => !h.sold);

    // Mortgages and loans (real balances).
    // Schedules are in nominal dollars, shown here in today's dollars.
    const debtYear = debtYears[t - 1];
    let planHecs = null;
    let repaid = 0;
    for (const kind of DEBT_KINDS) {
      if (kind === 'mortgage' && existingMortgageCleared) { b.mortgage = 0; continue; }
      const own = debtYear ? debtList.filter((d) => d.kind === kind) : [];
      b[kind] = own.reduce((s, d) => s + (debtYear.balances[d.key] || 0), 0) / deflate;
      repaid += own.reduce((s, d) => s + (debtYear.paid[d.key] || 0), 0);
    }
    if (planHasHecs) {
      const own = debtYear ? debtList.filter((d) => d.kind === 'hecs') : [];
      planHecs = own.reduce((s, d) => s + (debtYear.balances[d.key] || 0), 0) / deflate;
      repaid += own.reduce((s, d) => s + (debtYear.paid[d.key] || 0), 0);
    }
    // Up to today's repayments come out of the expenses they already sit in;
    // anything above is extra.
    const usual = Math.min(repaid, repaymentsNow);
    const usualRepayments = (repaymentsNow > 0 ? (usual / repaymentsNow) * repaymentsInExpenses : 0) / deflate;
    const extraRepayments = (repaid - usual) / deflate;
    let eventRepayments = 0;
    for (const l of eventLoans) {
      if (l.cleared || t < l.start) continue;
      const months = (t - l.start + 1) * 12;
      const nominalBefore = balanceAfter(l.principal, l.rate, l.term, months - 12);
      if (nominalBefore > 0) eventRepayments += (Math.min(12, l.term * 12 - (months - 12)) * monthlyRepayment(l.principal, l.rate, l.term)) / deflate;
      l.balance = balanceAfter(l.principal, l.rate, l.term, months) / deflate;
    }
    const eventMortgage = eventLoans.reduce((s, l) => s + (l.cleared ? 0 : l.balance || 0), 0);

    // Income and tax.
    const { salary, extra, sg, voluntary, deduction } = incomeAt(inp, ctx, sched, t);
    // Capital gains: 50% discount until the CGT reform year, then the real
    // (indexed) gain with a 30% minimum rate. Values here are already real.
    const reformed = inp.startYear + t >= cgtReformYear;
    // The standard deduction comes off labour income only (incomeAt), so it is
    // taken here and the tax tables run on the result as-is.
    const assessable = Math.max(0, salary + extra - voluntary) + (reformed ? 0 : capitalGain * (1 - num(ctx.cgt && ctx.cgt.discountRate, 0.5)));
    const taxable = Math.max(0, assessable - deduction);
    const noSd = { standardDeduction: false };
    const it = computeIncomeTax(taxable, ctx.date, noSd);
    let tax = it.totalTax;
    if (reformed && capitalGain > 0) {
      const marginal = computeIncomeTax(taxable + capitalGain, ctx.date, noSd).totalTax - tax;
      tax += Math.max(marginal, 0.3 * capitalGain);
    }
    const partnerIncomeNow = working && inp.partnerIncome > 0 ? inp.partnerIncome * (1 + realGrowth) ** (t - 1) : 0;
    // Both people's MLS income on the same footing: taxable income after the
    // standard deduction (the partner's tax below applies it by default).
    const partnerIt = partnerIncomeNow > 0 ? computeIncomeTax(partnerIncomeNow, ctx.date) : null;
    const partnerMlsIncome = partnerIt ? partnerIt.taxableIncome : 0;
    const memberMlsIncome = it.taxableIncome + voluntary;
    const uncovered = !inp.privateHospitalCover;
    if (uncovered) tax += medicareLevySurcharge(memberMlsIncome, inp.partner, ctx, partnerMlsIncome, inp.dependants);
    const partnerMls = uncovered && partnerIt
      ? medicareLevySurcharge(partnerMlsIncome, inp.partner, ctx, memberMlsIncome, inp.dependants) : 0;
    // Repayment income = taxable income (after the standard deduction) + reportable super.
    const hecsRepay = b.hecs > 0 ? computeHecsRepayment(it.taxableIncome + voluntary, b.hecs, ctx.date).annualRepayment : 0;
    b.hecs = Math.max(0, b.hecs - hecsRepay);
    if (planHecs != null) b.hecs = Math.min(b.hecs, planHecs);
    const partnerTakeHome = partnerIt ? partnerIncomeNow - partnerIt.totalTax - partnerMls : 0;
    const takeHome = assessable - tax - hecsRepay + partnerTakeHome + (reformed ? capitalGain : capitalGain * num(ctx.cgt && ctx.cgt.discountRate, 0.5)) - capitalGain;

    // Age Pension (means-tested on last year's closing position).
    const agePension = age >= apAge ? agePensionAnnual({
      partner: inp.partner, homeowner,
      financialAssets: Math.max(0, b.cash) + b.investments + b.super,
      otherAssets: b.other, employment: salary,
    }, ctx) : 0;

    // Spending.
    const owned = bought.filter((h) => !h.sold);
    const rentSaved = owned.reduce((s, h) => s + h.rentSaved, 0);
    const living = inp.monthlyExpenses * 12 - repaymentsInExpenses;
    const lifestyle = working || inp.retirementSameAsToday ? Math.max(0, living - rentSaved) : inp.retirementSpendMonthly * 12;
    const base = lifestyle + usualRepayments;
    if (!working && notes.retirementSpend == null) notes.retirementSpend = base;
    const homeCosts = owned.reduce((s, h) => s + (h.yearlyCosts > 0 ? h.yearlyCosts : h.value * A.homeOngoingCostPct), 0);
    const expenses = base + ev.expenses + eventRepayments + homeCosts + extraRepayments;

    // Personal (non-concessional, after-tax) super contributions while working.
    const ncc = working ? Math.min(inp.nonConcessional, ctx.super.nonConcessionalCap) : 0;

    const income = takeHome + agePension + ev.untaxedIn;
    const net = income - expenses - ev.lumpOut - ncc;

    // Super contributions (concessional after 15% contributions tax) and windfalls.
    const superIn = (sg + voluntary) * (1 - contribTax) + ncc;
    b.super += superIn;
    const nccRoom = Math.max(0, ctx.super.nonConcessionalCap - ncc);
    b.super += Math.min(ev.toSuper, nccRoom);
    b.investments += Math.max(0, ev.toSuper - nccRoom) + ev.toInvest;
    b.cash += ev.toCash;

    // Surplus / shortfall.
    let drawdown = 0;
    let fromSuper = 0;
    let fromPension = 0;
    if (net >= 0) {
      const buffer = Math.max(0, (working ? inp.monthlyExpenses : inp.retirementSpendMonthly) * A.emergencyBufferMonths);
      const toCash = Math.max(0, Math.min(net, buffer - b.cash));
      b.cash += toCash;
      b.investments += net - toCash;
    } else {
      let need = -net;
      const fromCash = Math.min(Math.max(0, b.cash), need); b.cash -= fromCash; need -= fromCash;
      const fromInv = Math.min(b.investments, need); b.investments -= fromInv; need -= fromInv;
      if (superAccessible) {
        fromSuper = Math.min(b.super, need); b.super -= fromSuper; need -= fromSuper;
        fromPension = Math.min(superPension, fromSuper); superPension -= fromPension;
      }
      drawdown = fromInv + fromSuper;
      if (need > 0.5) {
        b.cash -= need;
        if (depletedAt == null) depletedAt = age;
        for (const h of ev.buyHome) notes[h.id] = { shortfall: round(Math.min(need, h.upfront)), year: inp.startYear + t };
      }
    }
    // An earlier shortfall is repaid as soon as there is money to do it.
    if (b.cash < 0 && b.investments > 0) {
      const sold = Math.min(b.investments, -b.cash); b.investments -= sold; b.cash += sold; drawdown += sold;
    }
    // Minimum drawdown: top up to the age-based minimum from the retirement-phase
    // balance; anything beyond spending needs goes to the cash buffer, then investments.
    const topUp = Math.max(0, Math.min(minDraw, superPension) - fromPension);
    if (topUp > 0) {
      superPension -= topUp; b.super -= topUp;
      const buffer = Math.max(0, inp.retirementSpendMonthly * A.emergencyBufferMonths);
      const toCash = Math.max(0, Math.min(topUp, buffer - b.cash));
      b.cash += toCash;
      b.investments += topUp - toCash;
      drawdown += topUp;
    }

    rows.push(rowFor(t, inp, { ...b, mortgage: b.mortgage + eventMortgage }, homeValue + bought.reduce((s, h) => s + (h.sold ? 0 : h.value), 0), {
      income: takeHome + ev.untaxedIn, agePension, expenses: expenses + ev.lumpOut, net, superContributions: superIn, drawdown, superDrawn: fromSuper + topUp, tax: tax + hecsRepay,
    }, working, superPension));
  }
  return { rows, depletedAt, notes };
}

function rowFor(t, inp, b, homeValue, flows, working, superPension = 0) {
  const assets = { cash: b.cash, investments: b.investments, super: b.super, property: homeValue, other: b.other };
  const liabilities = { mortgage: b.mortgage, loans: b.loans, creditCards: b.creditCards, hecs: b.hecs, other: b.otherDebts };
  const assetsTotal = Object.values(assets).reduce((s, v) => s + v, 0);
  const liabilitiesTotal = Object.values(liabilities).reduce((s, v) => s + v, 0);
  const r = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v)]));
  return {
    t, age: inp.age + t, year: inp.startYear + t,
    phase: t === 0 ? 'today' : working ? 'working' : 'retired',
    assets: r(assets), liabilities: r(liabilities),
    assetsTotal: round(assetsTotal), liabilitiesTotal: round(liabilitiesTotal), netWorth: round(assetsTotal - liabilitiesTotal),
    liquid: round(Math.max(0, b.cash) + b.investments + b.super),
    superRetirementPhase: round(superPension),
    cashflow: r(flows),
  };
}

// ─── Deterministic + Monte Carlo ─────────────────────────────────────────────

function expectedReturns(ctx) {
  const A = ctx.forecast.assumptions;
  const r = { investments: real(A.nominalReturns.investments, A.inflation), super: real(A.nominalReturns.super, A.inflation) };
  return () => r;
}

/** Log-normal real-return generator with the configured volatility and correlation. */
function randomReturns(ctx, rand) {
  const A = ctx.forecast.assumptions;
  const lognormal = (mean, sd) => {
    const sigma = Math.sqrt(Math.log(1 + sd ** 2 / (1 + mean) ** 2));
    return { mu: Math.log(1 + mean) - sigma ** 2 / 2, sigma };
  };
  const inv = lognormal(real(A.nominalReturns.investments, A.inflation), A.volatility.investments);
  const sup = lognormal(real(A.nominalReturns.super, A.inflation), A.volatility.super);
  const rho = A.volatility.correlation;
  return () => {
    const [z1, z2] = normalPair(rand);
    const zs = rho * z1 + Math.sqrt(1 - rho ** 2) * z2;
    return { investments: Math.exp(inv.mu + inv.sigma * z1) - 1, super: Math.exp(sup.mu + sup.sigma * zs) - 1 };
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))))];
}

/** Seeded Monte Carlo: success probability + net-worth band by age. */
function monteCarlo(inp, ctx, { runs, seed } = {}) {
  const A = ctx.forecast.assumptions;
  const n = clamp(Math.round(num(runs, A.monteCarloRuns)), 10, 5000);
  const s = Math.round(num(seed, A.monteCarloSeed));
  const rand = prng(s);
  const N = inp.lifeExpectancy - inp.age;
  const byYear = Array.from({ length: N + 1 }, () => []);
  let successes = 0;
  for (let i = 0; i < n; i++) {
    const draw = randomReturns(ctx, rand);
    const { rows, depletedAt } = simulatePath(inp, ctx, draw);
    rows.forEach((row, t) => byYear[t].push(row.netWorth));
    const final = rows[rows.length - 1].netWorth;
    if (depletedAt == null && final >= inp.legacy) successes++;
  }
  const band = byYear.map((vals, t) => {
    vals.sort((a, b) => a - b);
    return { age: inp.age + t, p10: percentile(vals, 10), p50: percentile(vals, 50), p90: percentile(vals, 90) };
  });
  return { probability: Math.round((successes / n) * 100), runs: n, seed: s, band };
}

// ─── Milestones, suggestions, projection ─────────────────────────────────────

const EVENT_LABELS = {
  buy_home: 'Buy a home', sell_home: 'Sell a property', have_kid: 'Have a child', education_savings: 'Education costs',
  windfall: 'Windfall', additional_income: 'Additional income', pay_down_debt: 'Pay down debt', equity: 'Employee shares', custom: 'Custom event',
};

function milestones(inp, rows, depletedAt, ctx, retirementSpend) {
  const at = (age) => rows.find((r) => r.age === age);
  const out = [];
  const push = (key, age, label, detail) => {
    const row = at(age);
    if (row) out.push({ key, age, year: row.year, label, detail, netWorth: row.netWorth });
  };
  push('today', inp.age, 'Today', 'Your current net worth, from your linked and manual accounts.');
  if (inp.retire && inp.retirementAge > inp.age) push('retirement', inp.retirementAge, 'Retirement', `You stop working and spend about $${Math.round(retirementSpend).toLocaleString('en-AU')} a month in today's dollars.`);
  const pa = ctx.super.preservationAgeDefault;
  if (inp.retire && pa > inp.age) {
    const access = Math.max(pa, Math.min(inp.retirementAge, ctx.forecast.super.unrestrictedAccessAge));
    if (access > inp.age) push('super_access', access, 'Super access', `You can draw on super once you retire after ${pa} (your preservation age), or from ${ctx.forecast.super.unrestrictedAccessAge} regardless.`);
  }
  const apRow = rows.find((r) => r.t > 0 && r.cashflow.agePension > 0);
  const apAge = ctx.forecast.agePension.qualifyingAge;
  if (apRow) push('age_pension', apRow.age, 'Age Pension', `From ${apRow.age} you receive about $${Math.round(apRow.cashflow.agePension / 26).toLocaleString('en-AU')} a fortnight in today's dollars after the assets and income tests.`);
  else if (apAge > inp.age) push('age_pension', apAge, 'Age Pension', "You don't qualify in this forecast because your assets or income are above the Age Pension limits. We check again every year.");
  const md = (ctx.forecast.superMinDrawdown || []).find(([from, rate]) => rate >= 0.06 && from > inp.age);
  if (md && inp.retire && md[0] > inp.retirementAge && md[0] <= inp.lifeExpectancy && (at(md[0]) || {}).assets?.super > 0) {
    const prev = minDrawdownRate(md[0] - 1, ctx);
    push('min_drawdown', md[0], 'Minimum super drawdown', `In pension phase you must draw a minimum share of your super each year. It rises from ${Math.round(prev * 100)}% to ${Math.round(md[1] * 100)}% at ${md[0]}.`);
  }
  for (const e of inp.events) {
    if (startedBefore(inp, e)) continue;
    const age = inp.age + yearIndex(inp, e.year);
    if (age <= inp.lifeExpectancy) push(`event:${e.id || e.type}`, age, e.title || EVENT_LABELS[e.type], `${EVENT_LABELS[e.type]} in ${inp.startYear + (age - inp.age)}.`);
  }
  if (depletedAt != null) push('depleted', depletedAt, 'Savings run out', `Your cash, investments and accessible super run out at ${depletedAt} in this projection. The shortfall shows as negative cash until later income covers it.`);
  push('life_expectancy', inp.lifeExpectancy, 'Planning age', 'The forecast runs to your planning age. Change it in Customise data.');
  return out.sort((a, b) => a.age - b.age);
}

function deterministic(inp, ctx) {
  return simulatePath(inp, ctx, expectedReturns(ctx));
}

/**
 * "What if" ideas for the Exploration card, each with the change to net worth
 * at the planning age it would make. Illustrations only, never advice.
 */
function suggestions(inp, ctx, baseFinal) {
  const out = [];
  const tryPatch = (id, text, patch) => {
    const alt = { ...inp, ...patch };
    const final = deterministic(alt, ctx).rows.at(-1).netWorth;
    out.push({ id, text, patch, impact: round(final - baseFinal) });
  };
  const aud = (n) => `$${round(n).toLocaleString('en-AU')}`;
  if (inp.monthlyExpenses > 0) {
    const lower = inp.monthlyExpenses * 0.9;
    tryPatch('expenses_10', `Your monthly expenses are ${aud(inp.monthlyExpenses)}. What if you reduced them by 10% to ${aud(lower)}, freeing up ${aud(inp.monthlyExpenses - lower)} a month?`, { monthlyExpenses: round(lower) });
  }
  if (inp.retire && inp.retirementAge + 3 <= 75 && inp.retirementAge > inp.age) {
    tryPatch('retire_later', `What if you retired at ${inp.retirementAge + 3} instead of ${inp.retirementAge}? Three more working years add contributions and shorten the drawdown period.`, { retirementAge: inp.retirementAge + 3 });
  }
  const sg = inp.annualIncome * ctx.super.sgRate;
  const room = Math.max(0, ctx.super.concessionalCap - sg - inp.voluntaryConcessional);
  if (inp.annualIncome > 0 && room >= 1200 && (!inp.retire || inp.retirementAge > inp.age)) {
    const add = Math.min(room, 2400);
    tryPatch('concessional', `What if you added ${aud(add / 12)} a month in concessional (before-tax) super contributions? You have about ${aud(room)} of this year's ${aud(ctx.super.concessionalCap)} cap left.`, { voluntaryConcessional: inp.voluntaryConcessional + add });
  }
  if (inp.annualIncome > 0 && inp.incomeGrowth < 0.05) {
    tryPatch('income_growth', `Your income currently grows ${(inp.incomeGrowth * 100).toFixed(1).replace(/\.0$/, '')}% a year in this scenario. What if it grew 5% a year?`, { incomeGrowth: 0.05 });
  }
  return out;
}

/**
 * Full projection for the Forecast page.
 * @returns {{ asOf, fy, realDollars, rows, current, future, milestones, success, summary, suggestions, lifestyle, assumptions, warnings }}
 */
function project(input, options = {}) {
  const ctx = withAssumptions(forecastContext(input.asOf), input.settings);
  const inp = normaliseInputs(input, ctx);
  const planned = debtPlanFor(inp, ctx);
  inp.debtPlan = planned;
  const { rows, depletedAt, notes: { retirementSpend: retiredYear, ...notes } } = deterministic(inp, ctx);
  // "Same as today" drops repayments that are cleared by the time they retire.
  const retirementSpend = inp.retirementSameAsToday && retiredYear != null ? retiredYear / 12 : inp.retirementSpendMonthly;
  const success = options.monteCarlo === false ? null : monteCarlo(inp, ctx, options);
  const current = rows[0].netWorth;
  const final = rows[rows.length - 1];
  const retireRow = rows.find((r) => r.age === inp.retirementAge);
  const peak = rows.reduce((m, r) => (r.netWorth > m.netWorth ? r : m), rows[0]);
  const apRow = rows.find((r) => r.t > 0 && r.cashflow.agePension > 0);
  const { details } = eventSchedule(inp, ctx);
  const eventDetails = { ...details };
  for (const e of inp.pastEvents) eventDetails[e.id] = { type: e.type, past: true };
  for (const [id, n] of Object.entries(notes)) eventDetails[id] = { ...(eventDetails[id] || {}), ...n };
  if (planned) {
    const pl = planned.plan;
    eventDetails[planned.eventId] = {
      type: 'pay_down_debt', strategy: pl.strategy, debts: pl.debts, debtFreeYear: pl.debtFreeYear,
      minimumsDebtFreeYear: pl.minimumsDebtFreeYear, interestSaved: pl.interestSaved, sameOrderBothStrategies: pl.sameOrderBothStrategies,
    };
  }
  const warnings = [];
  if (inp.events.some((e) => e.type === 'buy_home' && e.paymentType === 'loan' && num(e.depositPct, 20) / 100 < ctx.forecast.assumptions.lmiDepositThresholdPct)) {
    warnings.push("With a deposit under 20%, lenders usually charge lenders mortgage insurance (LMI). LMI isn't included in this forecast.");
  }
  if (inp.events.some((e) => e.type === 'buy_home' && details[e.id] && !details[e.id].stampDutyEstimated && !pos(e.purchaseCosts))) {
    warnings.push('Add a state to your Buy a home event to include a stamp duty estimate.');
  }
  for (const e of inp.events) {
    const n = notes[e.id];
    if (e.type === 'buy_home' && n && n.shortfall > 0) {
      warnings.push(`${e.title || EVENT_LABELS.buy_home} in ${n.year} costs about $${n.shortfall.toLocaleString('en-AU')} more upfront, in today's dollars, than the money this forecast has by then. Later figures assume you find the difference, so treat them with care.`);
    }
    if (e.type === 'sell_home' && n && n.notSold) {
      warnings.push(`${e.title || EVENT_LABELS.sell_home} in ${n.year} has no effect, because this forecast has no property to sell by then.`);
    }
    // The accounts hold one property total, so an earlier purchase can't be sold on its own.
    const boughtBefore = e.type === 'sell_home' && inp.pastEvents.find((x) => x.type === 'buy_home' && x.id === e.property);
    if (boughtBefore && n && !n.notSold && rows[0].assets.property > pos(boughtBefore.price) * 1.3) {
      warnings.push(`${e.title || EVENT_LABELS.sell_home} in ${n.year} sells all the property in your accounts, not only the home you bought in ${boughtBefore.year}. If you own more than one, treat later figures with care.`);
    }
  }
  // Display in future (nominal) dollars when the member turns off "Show in today's dollars".
  const A = ctx.forecast.assumptions;
  const grow = (t) => (inp.realDollars ? 1 : (1 + A.inflation) ** t);
  const ageT = (age) => age - inp.age;
  const scaleObj = (o, f) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round(v * f)]));
  const outRows = inp.realDollars ? rows : rows.map((r) => {
    const f = grow(r.t);
    return { ...r, assets: scaleObj(r.assets, f), liabilities: scaleObj(r.liabilities, f), assetsTotal: round(r.assetsTotal * f), liabilitiesTotal: round(r.liabilitiesTotal * f), netWorth: round(r.netWorth * f), liquid: round(r.liquid * f), superRetirementPhase: round(r.superRetirementPhase * f), cashflow: scaleObj(r.cashflow, f) };
  });
  const outFinal = outRows[outRows.length - 1];
  const outSuccess = success && !inp.realDollars
    ? { ...success, band: success.band.map((x) => { const f = grow(ageT(x.age)); return { age: x.age, p10: round(x.p10 * f), p50: round(x.p50 * f), p90: round(x.p90 * f) }; }) }
    : success;
  const ms = milestones(inp, rows, depletedAt, ctx, retirementSpend).map((m) => ({ ...m, netWorth: round(m.netWorth * grow(ageT(m.age))) }));
  const retireOut = retireRow ? outRows[retireRow.t] : null;
  const peakOut = outRows.reduce((m, r) => (r.netWorth > m.netWorth ? r : m), outRows[0]);
  return {
    asOf: input.asOf, fy: ctx.fy, realDollars: inp.realDollars,
    rows: outRows,
    current: { netWorth: current },
    future: { age: outFinal.age, netWorth: outFinal.netWorth, change: outFinal.netWorth - current, changePct: current !== 0 ? Math.round(((outFinal.netWorth - current) / Math.abs(current)) * 1000) / 10 : null },
    milestones: ms,
    success: outSuccess,
    summary: {
      age: inp.age, retirementAge: inp.retire ? inp.retirementAge : null, lifeExpectancy: inp.lifeExpectancy,
      netWorthAtRetirement: retireOut ? retireOut.netWorth : null,
      peakNetWorth: inp.realDollars ? peak.netWorth : peakOut.netWorth, peakAge: inp.realDollars ? peak.age : peakOut.age,
      depletionAge: depletedAt,
      agePensionStartAge: apRow ? apRow.age : null,
      agePensionFortnightly: apRow ? Math.round(apRow.cashflow.agePension / 26) : null,
      retirementSpendMonthly: round(retirementSpend),
      legacy: inp.legacy,
      successProbability: success ? success.probability : null,
    },
    suggestions: options.suggestions === false ? [] : suggestions(inp, ctx, final.netWorth).map((x) => ({ ...x, impact: round(x.impact * grow(final.t)) })),
    lifestyle: lifestyleOptions(inp, ctx),
    eventDetails,
    assumptions: {
      inflation: A.inflation,
      nominalReturns: A.nominalReturns,
      sgRate: ctx.super.sgRate,
      concessionalCap: ctx.super.concessionalCap,
      nonConcessionalCap: ctx.super.nonConcessionalCap,
      preservationAge: ctx.super.preservationAgeDefault,
      agePensionAge: ctx.forecast.agePension.qualifyingAge,
      monteCarloRuns: success ? success.runs : A.monteCarloRuns,
    },
    warnings,
  };
}

module.exports = {
  EVENT_TYPES, EVENT_LABELS, PER_YEAR,
  forecastContext, withAssumptions, vestedUnits, equitySale, minDrawdownRate, medicareLevySurcharge, lifestyleOptions, retirementSpendMonthly, agePensionAnnual,
  monthlyRepayment, balanceAfter, normaliseInputs, simulatePath, monteCarlo, project, prng,
};
