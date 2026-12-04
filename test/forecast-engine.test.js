'use strict';
// Deterministic tests for the Forecast projection engine (lib/forecast-engine.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../lib/forecast-engine');
const { getConstants } = require('../lib/au-constants');

const AS_OF = '2026-11-30';
const ctx = engine.forecastContext(AS_OF);
const C = getConstants(AS_OF);

function base(overrides = {}) {
  return {
    asOf: AS_OF,
    age: 32,
    balances: { cash: 21000, investments: 20600, super: 68500, loans: 11200, hecs: 23400 },
    settings: { annualIncome: 95000, incomeGrowthPct: 3, monthlyExpenses: 3200, lifestyle: 'reasonable', retirementAge: 67, lifeExpectancy: 92 },
    events: [],
    ...overrides,
  };
}

test('forecast constants come from the current FY set in shared/au-constants.json', () => {
  assert.equal(ctx.fy, '2026-27');
  assert.equal(ctx.super.sgRate, C.super.sgRate);
  assert.equal(ctx.forecast.agePension.qualifyingAge, 67);
  assert.equal(ctx.forecast.needsHumanReview, true);
});

test('loan maths: repayment and amortised balance', () => {
  assert.equal(Math.round(engine.monthlyRepayment(500000, 0.06, 30) * 100) / 100, 2997.75);
  assert.equal(engine.balanceAfter(500000, 0.06, 30, 360), 0);
  assert.equal(engine.balanceAfter(12000, 0, 1, 6), 6000);
  const half = engine.balanceAfter(500000, 0.06, 30, 180);
  assert.ok(half > 300000 && half < 360000, `balance after 15 years ${half}`);
});

test('Age Pension: full rate, assets-test taper and income-test taper', () => {
  const ap = ctx.forecast.agePension;
  assert.equal(engine.agePensionAnnual({ partner: false, homeowner: true, financialAssets: 0 }, ctx), Math.round(ap.maxFortnightlySingle * 26));
  assert.equal(engine.agePensionAnnual({ partner: true, homeowner: true, financialAssets: 0 }, ctx), Math.round(ap.maxFortnightlyCoupleCombined * 26));
  // $100,000 over the single homeowner threshold → $300 a fortnight less (assets test binds).
  const assets = ap.assetsTest.singleHomeowner + 100000;
  const deemed = ap.deeming.thresholdSingle * ap.deeming.lowerRate + (assets - ap.deeming.thresholdSingle) * ap.deeming.upperRate;
  const incomeRed = Math.max(0, deemed / 26 - ap.incomeTest.freeAreaSingleFortnightly) * ap.incomeTest.taperRate;
  assert.ok(incomeRed < 300, 'assets test is the binding test in this case');
  assert.equal(engine.agePensionAnnual({ partner: false, homeowner: true, financialAssets: assets }, ctx), Math.round((ap.maxFortnightlySingle - 300) * 26));
  // Non-homeowners get a higher assets threshold.
  assert.equal(engine.agePensionAnnual({ partner: false, homeowner: false, financialAssets: assets }, ctx) >
    engine.agePensionAnnual({ partner: false, homeowner: true, financialAssets: assets }, ctx), true);
  // Employment income only (no assets): income test, after the Work Bonus.
  const employment = 52000; // $2,000 a fortnight
  const wb = ap.workBonus.fortnightly;
  const expected = Math.round(Math.max(0, ap.maxFortnightlySingle - (2000 - wb - ap.incomeTest.freeAreaSingleFortnightly) * ap.incomeTest.taperRate) * 26);
  assert.equal(engine.agePensionAnnual({ partner: false, homeowner: true, financialAssets: 0, employment }, ctx), expected);
  // Very large assets cut it to zero.
  assert.equal(engine.agePensionAnnual({ partner: false, homeowner: true, financialAssets: 5_000_000 }, ctx), 0);
});

test('lifestyle options anchor to the ASFA standards', () => {
  const a = ctx.forecast.asfaRetirementStandard;
  const single = engine.lifestyleOptions({ partner: false, monthlyExpenses: 3200 }, ctx);
  assert.deepEqual(single, {
    frugal: Math.round(a.modestSingle / 12), reasonable: Math.round(a.comfortableSingle / 12), same: 3200,
    lavish: Math.round((a.comfortableSingle * ctx.forecast.lifestyle.lavishMultipleOfComfortable) / 12),
  });
  const couple = engine.lifestyleOptions({ partner: true, monthlyExpenses: 3200 }, ctx);
  assert.equal(couple.reasonable, Math.round(a.comfortableCouple / 12));
  assert.equal(engine.retirementSpendMonthly({ lifestyle: 'custom', retirementSpendMonthly: 5000 }, ctx), 5000);
});

test('projection is deterministic (same inputs and seed → identical output)', () => {
  const a = engine.project(base());
  const b = engine.project(base());
  assert.deepEqual(a, b);
  assert.equal(a.rows[0].age, 32);
  assert.equal(a.rows.at(-1).age, 92);
  assert.equal(a.rows.length, 92 - 32 + 1);
});

test('today row equals the net worth of the supplied balances', () => {
  const p = engine.project(base());
  assert.equal(p.current.netWorth, 21000 + 20600 + 68500 - 11200 - 23400);
  assert.equal(p.future.change, p.future.netWorth - p.current.netWorth);
});

test('no income, no spending: cash grows at the real cash rate only', () => {
  const p = engine.project({ asOf: AS_OF, age: 40, balances: { cash: 10000 }, settings: { annualIncome: 0, monthlyExpenses: 0, lifestyle: 'custom', retirementSpendMonthly: 0, retirementAge: 41, lifeExpectancy: 42 } }, { monteCarlo: false, suggestions: false });
  const A = ctx.forecast.assumptions;
  const rCash = (1 + A.nominalReturns.cash) / (1 + A.inflation) - 1;
  assert.equal(p.rows[1].assets.cash, Math.round(10000 * (1 + rCash)));
});

test('voluntary concessional contributions are capped at the remaining concessional cap', () => {
  const settings = { annualIncome: 100000, incomeGrowthPct: 2.5, monthlyExpenses: 0, retirementAge: 60, lifeExpectancy: 34, voluntaryConcessional: 1_000_000 };
  const p = engine.project({ asOf: AS_OF, age: 32, balances: {}, settings }, { monteCarlo: false, suggestions: false });
  const contrib = p.rows[1].cashflow.superContributions;
  assert.equal(contrib, Math.round(C.super.concessionalCap * (1 - ctx.forecast.super.contributionsTaxRate)));
});

test('super is not drawn before it can be accessed; shortfall shows as negative cash', () => {
  const p = engine.project({ asOf: AS_OF, age: 40, balances: { cash: 1000, super: 200000 }, settings: { annualIncome: 0, monthlyExpenses: 4000, retirementAge: 40, lifestyle: 'custom', retirementSpendMonthly: 4000, lifeExpectancy: 70 } }, { monteCarlo: false, suggestions: false });
  const at = (age) => p.rows.find((r) => r.age === age);
  assert.ok(at(45).assets.cash < 0, 'cash goes negative while super is preserved');
  assert.ok(at(45).assets.super > 200000, 'super keeps growing untouched before preservation age');
  assert.equal(p.summary.depletionAge, 41);
  assert.ok(at(61).assets.super < at(60).assets.super, 'super is drawn once retired past preservation age');
  assert.ok(p.milestones.some((m) => m.key === 'depleted' && m.age === 41));
});

test('Age Pension starts at the qualifying age for a retiree with modest assets', () => {
  const p = engine.project({ asOf: AS_OF, age: 60, balances: { cash: 20000, super: 150000, property: 600000 }, settings: { annualIncome: 0, monthlyExpenses: 3000, retirementAge: 60, lifestyle: 'frugal', lifeExpectancy: 90 } }, { suggestions: false, runs: 50 });
  assert.equal(p.summary.agePensionStartAge, 67);
  assert.ok(p.summary.agePensionFortnightly > 0);
  assert.ok(p.milestones.some((m) => m.key === 'age_pension' && m.age === 67));
  assert.equal(p.rows.find((r) => r.age === 66).cashflow.agePension, 0);
});

test('success probability: comfortable plan succeeds, underfunded plan fails', () => {
  const good = engine.project(base(), { suggestions: false, runs: 100 });
  assert.ok(good.success.probability >= 90, `got ${good.success.probability}`);
  const bad = engine.project({ asOf: AS_OF, age: 60, balances: { cash: 10000 }, settings: { annualIncome: 0, monthlyExpenses: 9000, retirementAge: 60, lifestyle: 'custom', retirementSpendMonthly: 9000, lifeExpectancy: 90 } }, { suggestions: false, runs: 100 });
  assert.equal(bad.success.probability, 0);
  assert.equal(good.success.band.length, good.rows.length);
  const b = good.success.band[30];
  assert.ok(b.p10 <= b.p50 && b.p50 <= b.p90);
});

test('a different seed changes the simulated paths but not the deterministic line', () => {
  const a = engine.project(base(), { suggestions: false, runs: 60, seed: 1 });
  const b = engine.project(base(), { suggestions: false, runs: 60, seed: 2 });
  assert.deepEqual(a.rows, b.rows);
  assert.notDeepEqual(a.success.band, b.success.band);
});

test('legacy target must be met for a path to count as a success', () => {
  const plain = engine.project(base(), { suggestions: false, runs: 60 });
  const legacy = engine.project(base({ settings: { ...base().settings, legacy: true, legacyAmount: 1e12 } }), { suggestions: false, runs: 60 });
  assert.ok(plain.success.probability > 0);
  assert.equal(legacy.success.probability, 0);
});

test('events: windfall adds, home purchase adds property and a mortgage, disabled events are ignored', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const plain = engine.project(base(), opts);
  const wind = engine.project(base({ events: [{ id: 'w', type: 'windfall', year: 2030, amount: 50000, destination: 'investments' }] }), opts);
  assert.ok(wind.future.netWorth > plain.future.netWorth);
  assert.equal(wind.rows.find((r) => r.year === 2030).netWorth - plain.rows.find((r) => r.year === 2030).netWorth, 50000);
  const off = engine.project(base({ events: [{ id: 'w', type: 'windfall', year: 2030, amount: 50000, enabled: false }] }), opts);
  assert.deepEqual(off.rows, plain.rows);

  const home = engine.project(base({ events: [{ id: 'h', type: 'buy_home', title: 'Buy a home', year: 2028, price: 800000, depositPct: 10, loanTermYears: 30, interestRate: 6 }] }), opts);
  const y = home.rows.find((r) => r.year === 2028);
  assert.equal(y.assets.property, 800000);
  assert.ok(y.liabilities.mortgage > 600000 && y.liabilities.mortgage < 720000);
  assert.ok(home.milestones.some((m) => m.key === 'event:h' && m.year === 2028 && m.label === 'Buy a home'));
  assert.equal(home.warnings.length, 2, 'LMI and stamp duty warnings');
  const paid = engine.project(base({ events: [{ id: 'h', type: 'buy_home', year: 2028, price: 800000, depositPct: 25, purchaseCosts: 30000 }] }), opts);
  assert.equal(paid.warnings.length, 0);
});

test('events: selling the home clears the property and its mortgage', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const p = engine.project({ asOf: AS_OF, age: 50, balances: { cash: 10000, property: 900000, mortgage: 300000 }, settings: { annualIncome: 90000, monthlyExpenses: 4000, retirementAge: 67, lifeExpectancy: 90 }, events: [{ id: 's', type: 'sell_home', year: 2035 }] }, opts);
  const y = p.rows.find((r) => r.year === 2035);
  assert.equal(y.assets.property, 0);
  assert.equal(y.liabilities.mortgage, 0);
  assert.ok(y.assets.investments > 500000);
});

test('events: a child adds costs for the chosen number of years', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const plain = engine.project(base(), opts);
  const kid = engine.project(base({ events: [{ id: 'k', type: 'have_kid', year: 2028, monthlyCost: 1000, years: 18 }] }), opts);
  const diff = (year) => kid.rows.find((r) => r.year === year).cashflow.expenses - plain.rows.find((r) => r.year === year).cashflow.expenses;
  assert.equal(diff(2028), 12000);
  assert.equal(diff(2045), 12000);
  assert.equal(diff(2046), 0);
});

test('suggestions report the change each what-if makes at the planning age', () => {
  const p = engine.project(base(), { monteCarlo: false });
  const ids = p.suggestions.map((s) => s.id);
  assert.ok(ids.includes('expenses_10'));
  assert.ok(ids.includes('retire_later'));
  // The impact equals a re-run with the 10% lower expenses.
  const lower = engine.project(base({ settings: { ...base().settings, monthlyExpenses: 2880 } }), { monteCarlo: false, suggestions: false });
  assert.equal(p.suggestions.find((s) => s.id === 'expenses_10').impact, lower.future.netWorth - p.future.netWorth);
  assert.ok(p.suggestions.find((s) => s.id === 'expenses_10').impact > 0);
});

test('Work Bonus: $300 a fortnight of employment income is not assessed', () => {
  const args = { partner: false, homeowner: true, financialAssets: 0, employment: 52000 };
  assert.equal(engine.agePensionAnnual(args, ctx), 13018);
  const off = { ...ctx, forecast: { ...ctx.forecast, agePension: { ...ctx.forecast.agePension, workBonus: undefined } } };
  assert.equal(engine.agePensionAnnual(args, off), 9118);
});

test('minimum pension drawdown rates follow the age bands', () => {
  const cases = [[64, 0.04], [65, 0.05], [74, 0.05], [75, 0.06], [84, 0.07], [85, 0.09], [94, 0.11], [95, 0.14]];
  for (const [age, rate] of cases) assert.equal(engine.minimumDrawdownRate(age, ctx), rate, `age ${age}`);
});

const retiredSettings = (spend) => ({ annualIncome: 0, monthlyExpenses: spend, lifestyle: 'custom', retirementSpendMonthly: spend, retirementAge: 70, lifeExpectancy: 80 });
const QUIET = { monteCarlo: false, suggestions: false };

test('minimum drawdown binds when spending needs are far below it', () => {
  const p = engine.project({ asOf: AS_OF, age: 70, balances: { cash: 0, super: 1_000_000 }, settings: retiredSettings(500) }, QUIET);
  const y1 = p.rows[1];
  assert.ok(y1.cashflow.superDrawn >= Math.round(0.05 * 1_000_000) - 1, `superDrawn ${y1.cashflow.superDrawn}`);
  // The excess beyond spending lands in cash (up to the buffer), then investments.
  assert.ok(y1.assets.cash + y1.assets.investments >= y1.cashflow.superDrawn - y1.cashflow.expenses - 5, 'excess is held outside super');
  assert.ok(y1.assets.investments > 0, 'excess beyond the cash buffer goes to investments');
});

test('transfer balance cap: only up to the cap moves into the retirement phase', () => {
  const run = (sup) => engine.project({ asOf: AS_OF, age: 66, balances: { cash: 0, super: sup }, settings: { ...retiredSettings(0), retirementAge: 66 } }, QUIET).rows[1];
  const big = run(3_000_000);
  const capped = run(2_100_000);
  const A = ctx.forecast.assumptions;
  const infl = A.inflation;
  const rSuper = (1 + A.nominalReturns.super) / (1 + infl) - 1;
  const gross = (1 + rSuper) * (1 + infl) - 1;
  const rTaxed = (1 + gross * (1 - ctx.super.earningsRateInAccumulation)) / (1 + infl) - 1;
  assert.ok(big.superRetirementPhase <= 2_100_000 * (1 + rSuper) + 1, `retirement phase ${big.superRetirementPhase}`);
  assert.equal(big.cashflow.agePension, 0);
  assert.equal(capped.cashflow.agePension, 0);
  // The extra $900,000 sits in accumulation, earning the taxed rate (no minimum is drawn on it).
  assert.ok(Math.abs((big.assets.super - capped.assets.super) - 900_000 * (1 + rTaxed)) <= 2,
    `difference ${big.assets.super - capped.assets.super}`);
});
