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
//   shortfall shows as negative cash.
// - Super phases: once retired and able to access super, up to the transfer
//   balance cap (opening balance) moves into the tax-free retirement phase
//   (0% earnings tax); any excess stays in accumulation (earnings taxed at the
//   accumulation rate, as does super held by someone aged 65+ who is still
//   working). At least the age-based minimum drawdown is paid from the
//   retirement-phase balance each year; any amount beyond spending needs goes
//   to the cash buffer, then investments. Shortfalls draw on the retirement-
//   phase balance first, then accumulation.
// - Existing loan repayments are assumed to already sit inside monthly
//   expenses: the engine only amortises the balances.
// - Success % = share of seeded Monte Carlo market paths (correlated log-normal
//   real returns on investments and super) where savings never run out before
//   the planning age and the legacy target, if any, is met.

const { getConstants, computeIncomeTax, computeHecsRepayment, CONSTANT_SETS } = require('./au-constants');

const EVENT_TYPES = ['buy_home', 'sell_home', 'have_kid', 'education_savings', 'windfall', 'additional_income', 'equity', 'custom'];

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
  return { date, fy: c.fy, super: c.super, forecast };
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

/** Minimum annual account-based pension drawdown rate for an age (first band with age < underAge). */
function minimumDrawdownRate(age, ctx) {
  const table = ctx.forecast.super.minimumPensionDrawdown;
  const band = table.find((e) => e.underAge == null || age < e.underAge);
  return band ? band.rate : 0;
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
function normaliseInputs({ asOf, age, balances = {}, settings = {}, events = [] }, ctx) {
  const b = balances;
  const s = settings;
  const startAge = clamp(Math.floor(num(age, 30)), 18, 99);
  const lifeExpectancy = clamp(Math.round(num(s.lifeExpectancy, ctx.forecast.lifeExpectancy.defaultPlanningAge)), startAge + 1, 110);
  return {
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
    voluntaryConcessional: pos(s.voluntaryConcessional),
    lifeExpectancy,
    legacy: s.legacy ? pos(s.legacyAmount) : 0,
    events: (Array.isArray(events) ? events : []).filter((e) => e && e.enabled !== false && EVENT_TYPES.includes(e.type)),
  };
}

// ─── Events → per-year effects ───────────────────────────────────────────────

const yearIndex = (inp, year) => Math.max(1, Math.round(num(year, inp.startYear + 1)) - inp.startYear);

/** Pre-computes event effects by year index (1..N). */
function eventSchedule(inp, ctx) {
  const N = inp.lifeExpectancy - inp.age;
  const infl = ctx.forecast.assumptions.inflation;
  const blank = () => ({ expenses: 0, rentSaved: 0, taxable: 0, untaxedIn: 0, lumpOut: 0, toInvest: 0, toSuper: 0, toCash: 0, buyHome: [], sellHome: false, mortgageRepay: 0 });
  const years = Array.from({ length: N + 1 }, blank);
  const loans = []; // event mortgages: { start, principal, rate, term }
  for (const e of inp.events) {
    const t0 = yearIndex(inp, e.year);
    const inRange = (t) => t >= 1 && t <= N;
    switch (e.type) {
      case 'buy_home': {
        if (!inRange(t0)) break;
        const price = pos(e.price);
        const cash = e.paymentType === 'cash';
        const deposit = cash ? price : price * clamp(num(e.depositPct, 20) / 100, 0, 1);
        const upfront = deposit + pos(e.purchaseCosts);
        years[t0].lumpOut += upfront;
        years[t0].buyHome.push({ price });
        if (!cash && price - deposit > 0) {
          loans.push({ start: t0, principal: price - deposit, rate: clamp(num(e.interestRate, 6) / 100, 0, 0.3), term: clamp(num(e.loanTermYears, 30), 1, 40) });
        }
        if (e.payingRent) for (let t = t0; t <= N; t++) years[t].rentSaved += pos(e.currentRent) * 12;
        break;
      }
      case 'sell_home':
        if (inRange(t0)) years[t0].sellHome = { price: e.price != null && e.price !== '' ? pos(e.price) : null };
        break;
      case 'have_kid': {
        const span = clamp(Math.round(num(e.years, 18)), 1, 30);
        for (let t = t0; t < t0 + span && t <= N; t++) years[t].expenses += pos(e.monthlyCost) * 12;
        break;
      }
      case 'education_savings':
        if (inRange(t0)) years[t0].lumpOut += pos(e.amount);
        break;
      case 'windfall':
        if (!inRange(t0)) break;
        if (e.destination === 'super') years[t0].toSuper += pos(e.amount);
        else if (e.destination === 'cash') years[t0].toCash += pos(e.amount);
        else years[t0].toInvest += pos(e.amount);
        break;
      case 'additional_income': {
        const end = e.endYear ? yearIndex(inp, e.endYear) : N;
        for (let t = t0; t <= Math.min(end, N); t++) years[t].taxable += pos(e.amount);
        break;
      }
      case 'equity':
        // Employee share scheme shares are generally taxed as income when they
        // vest (taxing point); the shares are then held as investments.
        if (inRange(t0)) { years[t0].taxable += pos(e.amount); years[t0].toInvest += pos(e.amount); years[t0].lumpOut += pos(e.amount); }
        break;
      case 'custom': {
        const span = clamp(Math.round(num(e.repeatYears, 1)), 1, 80);
        for (let t = t0; t < t0 + span && t <= N; t++) {
          if (e.direction === 'income') years[t].untaxedIn += pos(e.amount);
          else years[t].expenses += pos(e.amount);
        }
        break;
      }
      default:
    }
  }
  return { years, loans, infl };
}

// ─── One path ────────────────────────────────────────────────────────────────

/**
 * Runs one path. `returnsAt(t)` → { investments, super } real returns for year t.
 * Returns year rows (index 0 = today).
 */
function simulatePath(inp, ctx, returnsAt) {
  const A = ctx.forecast.assumptions;
  const infl = A.inflation;
  const rCash = real(A.nominalReturns.cash, infl);
  const rProperty = real(A.nominalReturns.property, infl);
  const sgRate = ctx.super.sgRate;
  const contribTax = ctx.forecast.super.contributionsTaxRate;
  const earningsTax = ctx.super.earningsRateInAccumulation;
  const preservationAge = ctx.super.preservationAgeDefault;
  const unrestrictedAge = ctx.forecast.super.unrestrictedAccessAge;
  const apAge = ctx.forecast.agePension.qualifyingAge;
  const realGrowth = real(inp.incomeGrowth, infl);
  const N = inp.lifeExpectancy - inp.age;
  const sched = eventSchedule(inp, ctx);

  const b = { ...inp.balances };
  // Existing debts amortise on assumed schedules (nominal), shown in real terms.
  const mortgage0 = b.mortgage;
  const other0 = { loans: b.loans, creditCards: b.creditCards, otherDebts: b.otherDebts };
  let homeValue = b.property;
  let homeowner = homeValue > 0;
  let existingMortgageCleared = false;
  // Homes bought through events carry ongoing costs (rates, insurance, upkeep);
  // an existing home's costs already sit inside monthly expenses.
  let boughtHomeValue = 0;
  const eventLoans = sched.loans.map((l) => ({ ...l, cleared: false }));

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
    const minDraw = pensionStarted && inPension ? minimumDrawdownRate(age, ctx) * superPension : 0;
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
    boughtHomeValue *= 1 + rProperty;
    // Other assets are held flat in real terms.

    // Home sale happens before purchases in the same year.
    if (ev.sellHome && homeValue > 0) {
      const gross = ev.sellHome.price != null ? ev.sellHome.price : homeValue;
      const debt = b.mortgage + eventLoans.reduce((s, l) => s + (l.cleared ? 0 : l.balance || 0), 0);
      const net = gross * (1 - A.homeSellingCostPct) - debt;
      homeValue = 0; boughtHomeValue = 0; homeowner = false; existingMortgageCleared = true; b.mortgage = 0;
      eventLoans.forEach((l) => { if (l.start <= t) l.cleared = true; });
      if (net >= 0) b.investments += net; else b.cash += net;
    }
    for (const h of ev.buyHome) { homeValue += h.price; boughtHomeValue += h.price; homeowner = true; }

    // Mortgages and loans (real balances).
    b.mortgage = existingMortgageCleared ? 0 : balanceAfter(mortgage0, A.existingMortgageRate, A.existingMortgageYears, t * 12) / deflate;
    for (const k of Object.keys(other0)) b[k] = balanceAfter(other0[k], A.otherDebtRate, A.otherDebtYears, t * 12) / deflate;
    let eventRepayments = 0;
    for (const l of eventLoans) {
      if (l.cleared || t < l.start) { if (l.cleared) l.balance = 0; continue; }
      const months = (t - l.start + 1) * 12;
      const nominalBefore = balanceAfter(l.principal, l.rate, l.term, months - 12);
      if (nominalBefore > 0) eventRepayments += (Math.min(12, l.term * 12 - (months - 12)) * monthlyRepayment(l.principal, l.rate, l.term)) / deflate;
      l.balance = balanceAfter(l.principal, l.rate, l.term, months) / deflate;
    }
    const eventMortgage = eventLoans.reduce((s, l) => s + (l.cleared ? 0 : l.balance || 0), 0);

    // Income and tax.
    const salary = working ? inp.annualIncome * (1 + realGrowth) ** (t - 1) : 0;
    const extra = (working ? inp.additionalIncome : 0) + ev.taxable;
    const sg = salary * sgRate;
    const capRoom = Math.max(0, ctx.super.concessionalCap - sg);
    const voluntary = working ? Math.min(inp.voluntaryConcessional, capRoom, salary) : 0;
    const taxable = Math.max(0, salary + extra - voluntary);
    const it = computeIncomeTax(taxable, ctx.date);
    const tax = it.totalTax;
    // Repayment income = taxable income (after the standard deduction) + reportable super.
    const hecsRepay = b.hecs > 0 ? computeHecsRepayment(it.taxableIncome + voluntary, b.hecs, ctx.date).annualRepayment : 0;
    b.hecs = Math.max(0, b.hecs - hecsRepay);
    const partnerTakeHome = working && inp.partnerIncome > 0
      ? inp.partnerIncome * (1 + realGrowth) ** (t - 1) - computeIncomeTax(inp.partnerIncome * (1 + realGrowth) ** (t - 1), ctx.date).totalTax : 0;
    const takeHome = taxable - tax - hecsRepay + partnerTakeHome;

    // Age Pension (means-tested on last year's closing position).
    const agePension = age >= apAge ? agePensionAnnual({
      partner: inp.partner, homeowner,
      financialAssets: Math.max(0, b.cash) + b.investments + b.super,
      otherAssets: b.other, employment: salary,
    }, ctx) : 0;

    // Spending.
    const base = working ? Math.max(0, inp.monthlyExpenses * 12 - ev.rentSaved) : inp.retirementSpendMonthly * 12;
    const homeCosts = boughtHomeValue * A.homeOngoingCostPct;
    const expenses = base + ev.expenses + eventRepayments + homeCosts;

    const income = takeHome + agePension + ev.untaxedIn;
    const net = income - expenses - ev.lumpOut;

    // Super contributions (after 15% contributions tax) and windfalls.
    const superIn = (sg + voluntary) * (1 - contribTax);
    b.super += superIn;
    const nccRoom = ctx.super.nonConcessionalCap;
    b.super += Math.min(ev.toSuper, nccRoom);
    b.investments += Math.max(0, ev.toSuper - nccRoom) + ev.toInvest;
    b.cash += ev.toCash;

    // Surplus / shortfall.
    let drawdown = 0;
    let fromSuper = 0;
    let fromPension = 0;
    if (net >= 0) {
      const buffer = Math.max(0, (working ? inp.monthlyExpenses : inp.retirementSpendMonthly) * A.emergencyBufferMonths);
      const toCash = Math.max(0, Math.min(net, buffer - Math.max(0, b.cash)));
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
      }
    }

    // Minimum drawdown: top up to the age-based minimum from the retirement-phase
    // balance; anything beyond spending needs goes to the cash buffer, then investments.
    const topUp = Math.max(0, Math.min(minDraw, superPension) - fromPension);
    if (topUp > 0) {
      superPension -= topUp; b.super -= topUp;
      const buffer = Math.max(0, inp.retirementSpendMonthly * A.emergencyBufferMonths);
      const toCash = Math.max(0, Math.min(topUp, buffer - Math.max(0, b.cash)));
      b.cash += toCash;
      b.investments += topUp - toCash;
      drawdown += topUp;
    }

    rows.push(rowFor(t, inp, { ...b, mortgage: b.mortgage + eventMortgage }, homeValue, {
      income: takeHome + ev.untaxedIn, agePension, expenses: expenses + ev.lumpOut, net, superContributions: superIn, drawdown, superDrawn: fromSuper + topUp, tax: tax + hecsRepay,
    }, working, superPension));
  }
  return { rows, depletedAt };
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
  buy_home: 'Buy a home', sell_home: 'Sell home', have_kid: 'Have a child', education_savings: 'Education savings',
  windfall: 'Windfall', additional_income: 'Additional income', equity: 'Equity vests', custom: 'Custom event',
};

function milestones(inp, rows, depletedAt, ctx) {
  const at = (age) => rows.find((r) => r.age === age);
  const out = [];
  const push = (key, age, label, detail) => {
    const row = at(age);
    if (row) out.push({ key, age, year: row.year, label, detail, netWorth: row.netWorth });
  };
  push('today', inp.age, 'Today', 'Your current net worth, from your linked and manual accounts.');
  if (inp.retire && inp.retirementAge > inp.age) push('retirement', inp.retirementAge, 'Retirement', `You stop working at ${inp.retirementAge} and spend about $${inp.retirementSpendMonthly.toLocaleString('en-AU')} a month in today's dollars.`);
  const pa = ctx.super.preservationAgeDefault;
  if (inp.retire && pa > inp.age) {
    const access = Math.max(pa, Math.min(inp.retirementAge, ctx.forecast.super.unrestrictedAccessAge));
    if (access > inp.age) push('super_access', access, 'Super access', `Your super can be drawn on from ${access} in this scenario (preservation age ${pa} once retired, or ${ctx.forecast.super.unrestrictedAccessAge} regardless).`);
  }
  const apRow = rows.find((r) => r.t > 0 && r.cashflow.agePension > 0);
  if (apRow) push('age_pension', apRow.age, 'Age Pension starts', `This point reflects when the Age Pension starts: about $${Math.round(apRow.cashflow.agePension / 26).toLocaleString('en-AU')} a fortnight in today's dollars after the assets and income tests.`);
  for (const e of inp.events) {
    const age = inp.age + yearIndex(inp, e.year);
    if (age <= inp.lifeExpectancy) push(`event:${e.id || e.type}`, age, e.title || EVENT_LABELS[e.type], `${EVENT_LABELS[e.type]} in ${inp.startYear + (age - inp.age)}.`);
  }
  if (depletedAt != null) push('depleted', depletedAt, 'Savings run out', `Your cash, investments and accessible super run out at ${depletedAt} in this projection. Later shortfalls show as negative cash.`);
  push('life_expectancy', inp.lifeExpectancy, 'Planning age', `The projection runs to age ${inp.lifeExpectancy}.`);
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
  const ctx = forecastContext(input.asOf);
  const inp = normaliseInputs(input, ctx);
  const { rows, depletedAt } = deterministic(inp, ctx);
  const success = options.monteCarlo === false ? null : monteCarlo(inp, ctx, options);
  const current = rows[0].netWorth;
  const final = rows[rows.length - 1];
  const retireRow = rows.find((r) => r.age === inp.retirementAge);
  const peak = rows.reduce((m, r) => (r.netWorth > m.netWorth ? r : m), rows[0]);
  const apRow = rows.find((r) => r.t > 0 && r.cashflow.agePension > 0);
  const warnings = [];
  if (inp.events.some((e) => e.type === 'buy_home' && e.paymentType !== 'cash' && num(e.depositPct, 20) / 100 < ctx.forecast.assumptions.lmiDepositThresholdPct)) {
    warnings.push('With a deposit under 20%, lenders usually charge lenders mortgage insurance (LMI). LMI is not included in this projection.');
  }
  if (inp.events.some((e) => e.type === 'buy_home' && !pos(e.purchaseCosts))) {
    warnings.push('Stamp duty and purchase costs are not included for a home purchase until you enter them. Your state revenue office has a calculator.');
  }
  return {
    asOf: input.asOf, fy: ctx.fy, realDollars: true,
    rows,
    current: { netWorth: current },
    future: { age: final.age, netWorth: final.netWorth, change: final.netWorth - current, changePct: current !== 0 ? Math.round(((final.netWorth - current) / Math.abs(current)) * 1000) / 10 : null },
    milestones: milestones(inp, rows, depletedAt, ctx),
    success,
    summary: {
      age: inp.age, retirementAge: inp.retire ? inp.retirementAge : null, lifeExpectancy: inp.lifeExpectancy,
      netWorthAtRetirement: retireRow ? retireRow.netWorth : null,
      peakNetWorth: peak.netWorth, peakAge: peak.age,
      depletionAge: depletedAt,
      agePensionStartAge: apRow ? apRow.age : null,
      agePensionFortnightly: apRow ? Math.round(apRow.cashflow.agePension / 26) : null,
      retirementSpendMonthly: inp.retirementSpendMonthly,
      legacy: inp.legacy,
      successProbability: success ? success.probability : null,
    },
    suggestions: options.suggestions === false ? [] : suggestions(inp, ctx, final.netWorth),
    lifestyle: lifestyleOptions(inp, ctx),
    assumptions: {
      inflation: ctx.forecast.assumptions.inflation,
      nominalReturns: ctx.forecast.assumptions.nominalReturns,
      sgRate: ctx.super.sgRate,
      concessionalCap: ctx.super.concessionalCap,
      preservationAge: ctx.super.preservationAgeDefault,
      agePensionAge: ctx.forecast.agePension.qualifyingAge,
    },
    warnings,
  };
}

module.exports = {
  EVENT_TYPES, EVENT_LABELS,
  forecastContext, lifestyleOptions, retirementSpendMonthly, agePensionAnnual, minimumDrawdownRate,
  monthlyRepayment, balanceAfter, normaliseInputs, simulatePath, monteCarlo, project, prng,
};
