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

  const home = engine.project(base({ events: [{ id: 'h', type: 'buy_home', title: 'Buy a home', year: 2028, price: 800000, paymentType: 'loan', depositPct: 10, loanTermYears: 30, interestRate: 6 }] }), opts);
  const y = home.rows.find((r) => r.year === 2028);
  assert.equal(y.assets.property, 800000);
  assert.ok(y.liabilities.mortgage > 600000 && y.liabilities.mortgage < 720000);
  assert.ok(home.milestones.some((m) => m.key === 'event:h' && m.year === 2028 && m.label === 'Buy a home'));
  assert.equal(home.warnings.length, 3, 'LMI, stamp duty and not enough money warnings');
  const paid = engine.project(base({ events: [{ id: 'h', type: 'buy_home', year: 2028, price: 800000, paymentType: 'loan', depositPct: 25, purchaseCosts: 30000 }], balances: { cash: 300000 } }), opts);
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

// ─── Forecast code batch (Dec 2026): new events and settings ─────────────────

test('buy a home: pay in full by default, stamp duty estimate from the state, explicit ownership costs', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const p = engine.project(base({ balances: { cash: 900000, investments: 20600, super: 68500 }, events: [{ id: 'h', type: 'buy_home', year: 2029, price: 850000, region: 'NSW', councilRates: 2000, homeInsurance: 1800 }] }), opts);
  const d = p.eventDetails.h;
  assert.equal(d.deposit, 850000);
  assert.equal(d.loanAmount, 0);
  assert.equal(d.stampDuty, 32437);
  assert.equal(d.upfront, 850000 + 32437);
  assert.equal(p.rows.find((r) => r.year === 2029).liabilities.mortgage, 0);
  const fhb = engine.project(base({ events: [{ id: 'h', type: 'buy_home', year: 2029, price: 780000, region: 'NSW', firstHomeBuyer: true }] }), opts);
  assert.equal(fhb.eventDetails.h.stampDuty, 0);
  assert.equal(fhb.eventDetails.h.stampDutyRelief, 'exempt');
  const loan = engine.project(base({ events: [{ id: 'h', type: 'buy_home', year: 2029, price: 850000, paymentType: 'loan', depositPct: 10, interestRate: 6.2, loanTermYears: 30, region: 'NSW' }] }), opts);
  assert.equal(loan.eventDetails.h.loanAmount, 765000);
  assert.equal(loan.eventDetails.h.monthlyRepayment, Math.round(engine.monthlyRepayment(765000, 0.062, 30)));
  assert.equal(loan.eventDetails.h.lmiLikely, true);
});

test('sell a property: selling costs, linked loan, and CGT only when it is not the main residence', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const input = (sale) => ({ asOf: AS_OF, age: 50, balances: { cash: 10000, property: 900000, mortgage: 300000 }, settings: { annualIncome: 90000, monthlyExpenses: 4000, retirementAge: 67, lifeExpectancy: 90 }, events: [{ id: 's', type: 'sell_home', year: 2035, property: 'existing', price: 1200000, sellingCostPct: 2.5, ...sale }] });
  const main = engine.project(input({}), opts);
  assert.equal(main.eventDetails.s.sellingCosts, 30000);
  assert.equal(main.eventDetails.s.capitalGain, 0);
  assert.ok(main.eventDetails.s.loanRepaid > 0);
  const invest = engine.project(input({ mainResidence: false }), opts);
  assert.equal(invest.eventDetails.s.capitalGain, 1200000 - 30000 - 900000);
  assert.ok(invest.future.netWorth < main.future.netWorth, 'CGT lowers net worth');
  const keepLoan = engine.project(input({ payOffLoan: false }), opts);
  assert.equal(keepLoan.eventDetails.s.loanRepaid, 0);
  assert.ok(keepLoan.rows.find((r) => r.year === 2035).liabilities.mortgage > 0);
});

test('income events: frequency, franked dividends and one-offs', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const plain = engine.project(base(), opts);
  const monthly = engine.project(base({ events: [{ id: 'a', type: 'additional_income', year: 2027, amount: 1000, frequency: 'monthly', endYear: 2027 }] }), opts);
  const yearly = engine.project(base({ events: [{ id: 'a', type: 'additional_income', year: 2027, amount: 12000, frequency: 'yearly', endYear: 2027 }] }), opts);
  assert.equal(monthly.rows.find((r) => r.year === 2027).netWorth, yearly.rows.find((r) => r.year === 2027).netWorth);
  const once = engine.project(base({ events: [{ id: 'a', type: 'additional_income', year: 2027, amount: 12000, frequency: 'one_off' }] }), opts);
  assert.equal(once.rows.find((r) => r.year === 2028).cashflow.income, plain.rows.find((r) => r.year === 2028).cashflow.income);
  const div = engine.project(base({ events: [{ id: 'd', type: 'additional_income', incomeType: 'dividends', franked: true, year: 2027, amount: 7000, frequency: 'yearly', endYear: 2027 }] }), opts);
  const unfranked = engine.project(base({ events: [{ id: 'd', type: 'additional_income', incomeType: 'dividends', franked: false, year: 2027, amount: 7000, frequency: 'yearly', endYear: 2027 }] }), opts);
  assert.ok(div.rows.find((r) => r.year === 2027).cashflow.income > unfranked.rows.find((r) => r.year === 2027).cashflow.income, 'franking credits offset tax');
});

test('pay down debt: extra repayments clear the car loan sooner and appear in the event details', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const debts = [{ key: 'car', label: 'Car loan', kind: 'loans', balance: 12400, rate: 0.079 }, { key: 'hecs', label: 'HECS-HELP', kind: 'hecs', balance: 18200 }];
  const input = (events) => base({ balances: { cash: 43210, investments: 80082, super: 79228, loans: 12400, hecs: 18200 }, debts, events });
  const p = engine.project(input([{ id: 'p', type: 'pay_down_debt', year: 2027, extraMonthly: 300, strategy: 'avalanche', include: ['car', 'hecs'] }]), opts);
  const d = p.eventDetails.p;
  assert.equal(d.type, 'pay_down_debt');
  assert.deepEqual(d.debts.map((x) => x.key), ['car', 'hecs']);
  assert.ok(d.debtFreeYear <= d.minimumsDebtFreeYear);
  assert.ok(d.interestSaved > 0);
  const plain = engine.project(input([]), opts);
  const y = 2028;
  assert.ok(p.rows.find((r) => r.year === y).liabilities.loans < plain.rows.find((r) => r.year === y).liabilities.loans + 1);
});

test('employee shares: vesting, sale gain taxed in the sale year', () => {
  assert.equal(engine.vestedUnits({ number: 2000, grantDate: '2025-07-01', vesting: 'yearly4' }, '2026-07-01'), 500);
  assert.equal(engine.vestedUnits({ number: 2000, grantDate: '2025-07-01', vesting: 'yearly4' }, '2026-06-30'), 0);
  assert.equal(engine.vestedUnits({ number: 1600, grantDate: '2025-07-01', vesting: 'quarterly4' }, '2026-07-01'), 400);
  assert.equal(engine.vestedUnits({ number: 900, grantDate: '2025-07-01', vesting: 'yearly3' }, '2030-01-01'), 900);
  const sale = engine.equitySale({ grants: [{ type: 'rsu', number: 2000, grantDate: '2025-07-01', vesting: 'yearly4' }], saleDate: '2030-07-01', sharesToSell: 2000, salePrice: 6.5 });
  assert.deepEqual([sale.sold, sale.gain], [2000, 13000]);
  const opt = engine.equitySale({ grants: [{ type: 'options', number: 2000, grantDate: '2025-07-01', vesting: 'yearly4' }], saleDate: '2028-07-01', sharesToSell: 2000, salePrice: 6.5, exercisePrice: 2 });
  assert.deepEqual([opt.sold, opt.exerciseCost ?? opt.cost, opt.gain], [1500, 3000, 1500 * 4.5]);
  const opts = { monteCarlo: false, suggestions: false };
  const p = engine.project(base({ events: [{ id: 'q', type: 'equity', year: 2030, grants: [{ type: 'rsu', number: 2000, grantDate: '2025-07-01', vesting: 'yearly4' }], saleDate: '2030-07-01', sharesToSell: 2000, salePrice: 6.5 }] }), opts);
  const plain = engine.project(base(), opts);
  const diff = p.rows.find((r) => r.year === 2030).netWorth - plain.rows.find((r) => r.year === 2030).netWorth;
  assert.ok(diff > 6000 && diff < 13000, `after-tax gain ${diff}`);
  assert.equal(p.eventDetails.q.gain, 13000);
});

test('settings: Medicare levy surcharge without hospital cover, personal super contributions, own growth and inflation', () => {
  const opts = { monteCarlo: false, suggestions: false };
  const s = { annualIncome: 130000, incomeGrowthPct: 3, monthlyExpenses: 3200, retirementAge: 67, lifeExpectancy: 92 };
  const covered = engine.project(base({ settings: s }), opts);
  const uncovered = engine.project(base({ settings: { ...s, privateHospitalCover: false } }), opts);
  assert.equal(engine.medicareLevySurcharge(130000, false, ctx), 130000 * 0.0125);
  assert.equal(engine.medicareLevySurcharge(100000, false, ctx), 0);
  // Couples: the tier follows combined income against the family thresholds,
  // and the member pays only on their own income.
  const familyBase = ctx.privateHealth.mlsFamilyTiers[0].upTo;
  assert.equal(engine.medicareLevySurcharge(familyBase - 20000, true, ctx, 10000), 0);
  assert.ok(engine.medicareLevySurcharge(familyBase - 20000, true, ctx, 30000) > 0);
  assert.equal(engine.medicareLevySurcharge(familyBase - 20000, true, ctx, 30000),
    Math.round((familyBase - 20000) * ctx.privateHealth.mlsFamilyTiers[1].rate * 100) / 100);
  assert.ok(uncovered.rows[1].cashflow.tax - covered.rows[1].cashflow.tax >= 1600);
  const ncc = engine.project(base({ settings: { ...s, nonConcessional: 10000 } }), opts);
  assert.ok(ncc.rows[1].assets.super - covered.rows[1].assets.super > 9900);
  const growth = engine.project(base({ settings: { ...s, portfolioGrowthPct: 5 } }), opts);
  assert.ok(growth.future.netWorth < covered.future.netWorth);
  assert.equal(growth.assumptions.nominalReturns.investments, 0.05);
  const nominal = engine.project(base({ settings: { ...s, realDollars: false } }), opts);
  assert.equal(nominal.realDollars, false);
  assert.equal(nominal.rows[0].netWorth, covered.rows[0].netWorth);
  assert.equal(nominal.rows[10].netWorth, Math.round(covered.rows[10].netWorth * 1.025 ** 10) + (nominal.rows[10].netWorth - Math.round(covered.rows[10].netWorth * 1.025 ** 10)));
  assert.ok(Math.abs(nominal.rows[10].netWorth - covered.rows[10].netWorth * 1.025 ** 10) < 10);
});

test('Medicare levy surcharge: couples on one income footing, partner surcharge, single parents use family thresholds', () => {
  const opts = { monteCarlo: false, suggestions: false };
  // incomeGrowthPct equal to inflation keeps year 1 at today's salaries.
  const row1 = (s) => {
    const settings = { incomeGrowthPct: 2.5, monthlyExpenses: 3200, retirementAge: 67, lifeExpectancy: 92, ...s };
    const covered = engine.project(base({ balances: { cash: 21000 }, settings }), opts).rows[1].cashflow;
    const uncovered = engine.project(base({ balances: { cash: 21000 }, settings: { ...settings, privateHospitalCover: false } }), opts).rows[1].cashflow;
    return { tax: uncovered.tax - covered.tax, income: covered.income - uncovered.income };
  };
  // Both taxable incomes (after the standard deduction) sum below the $210,000 family threshold.
  assert.deepEqual(row1({ annualIncome: 106000, partner: true, partnerIncome: 105500 }), { tax: 0, income: 0 });
  // Combined income above the top family tier: each person pays 1.5% of their own income,
  // and the household take-home loses both surcharges.
  const rich = row1({ annualIncome: 351000, partner: true, partnerIncome: 100000 });
  const partnerTaxable = require('../lib/au-constants').computeIncomeTax(100000, ctx.date).taxableIncome;
  const partnerMls = Math.round(partnerTaxable * 0.015 * 100) / 100;
  assert.ok(Math.abs(rich.income - rich.tax - partnerMls) <= 1, `partner surcharge ${rich.income - rich.tax}`);
  // A single parent with two dependent children: family threshold + $1,500 for the second child.
  assert.deepEqual(row1({ annualIncome: 120000, dependants: 2 }), { tax: 0, income: 0 });
});

test('pension phase: minimum super drawdown moves money out of super and has a marker', () => {
  assert.equal(engine.minDrawdownRate(64, ctx), 0.04);
  assert.equal(engine.minDrawdownRate(70, ctx), 0.05);
  assert.equal(engine.minDrawdownRate(75, ctx), 0.06);
  assert.equal(engine.minDrawdownRate(96, ctx), 0.14);
  const p = engine.project(base({ balances: { cash: 43210, investments: 80082, super: 79228, hecs: 18200 }, settings: { annualIncome: 110000, incomeGrowthPct: 3, monthlyExpenses: 4200, retirementAge: 65, lifeExpectancy: 92 } }), { monteCarlo: false, suggestions: false });
  assert.ok(p.milestones.some((m) => m.key === 'min_drawdown' && m.age === 75));
  assert.ok(p.milestones.some((m) => m.key === 'age_pension'));
});

test('Work Bonus: $300 a fortnight of employment income is not assessed', () => {
  const args = { partner: false, homeowner: true, financialAssets: 0, employment: 52000 };
  assert.equal(engine.agePensionAnnual(args, ctx), 13018);
  const off = { ...ctx, forecast: { ...ctx.forecast, agePension: { ...ctx.forecast.agePension, workBonus: undefined } } };
  assert.equal(engine.agePensionAnnual(args, off), 9118);
});

test('minimum pension drawdown rates follow the age bands', () => {
  const cases = [[64, 0.04], [65, 0.05], [74, 0.05], [75, 0.06], [84, 0.07], [85, 0.09], [94, 0.11], [95, 0.14]];
  for (const [age, rate] of cases) assert.equal(engine.minDrawdownRate(age, ctx), rate, `age ${age}`);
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

test('standard deduction comes off work income only, never rent', () => {
  const { computeIncomeTax } = require('../lib/au-constants');
  const rent = [{ id: 'r', type: 'custom', direction: 'income', frequency: 'yearly', amount: 100000, year: 2027 }];
  // A retiree with $100,000 of rent: no work income, so no deduction.
  const retiree = engine.project({ asOf: AS_OF, age: 70, balances: { cash: 0 }, settings: { ...retiredSettings(0), retirementAge: 66 }, events: rent }, QUIET).rows[1];
  assert.equal(retiree.cashflow.tax, computeIncomeTax(100000, AS_OF, { standardDeduction: false }).totalTax);
  // A worker on $500 of pay and $100,000 of rent gets $500 off, not $1,000.
  const worker = engine.project(base({ balances: { cash: 0, hecs: 0 }, settings: { annualIncome: 500, incomeGrowthPct: 0, inflationPct: 0, monthlyExpenses: 100, retirementAge: 67, lifeExpectancy: 92 }, events: rent }), QUIET).rows[1];
  assert.equal(worker.liabilities.hecs, 0);
  assert.equal(worker.cashflow.tax, computeIncomeTax(100500 - 500, AS_OF, { standardDeduction: false }).totalTax);
});

test('a Pay down debt plan never credits a HELP repayment the projection did not charge', () => {
  const debts = [{ key: 'hecs', label: 'HECS-HELP', kind: 'hecs', balance: 1000 }];
  const settings = { annualIncome: 70000, incomeGrowthPct: 0, inflationPct: 0, monthlyExpenses: 3000, retirementAge: 67, lifeExpectancy: 92 };
  const run = (events) => engine.project(base({ balances: { cash: 20000, hecs: 1000 }, debts, settings, events }), QUIET).rows[1];
  const without = run([]);
  const withPlan = run([{ id: 'p', type: 'pay_down_debt', year: 2027, extraMonthly: 1, include: ['hecs'] }]);
  // The extra $12 a year is the only extra cash paid, so HELP falls by at most $12 more.
  assert.ok(without.liabilities.hecs - withPlan.liabilities.hecs <= 12 + 1,
    `HELP ${without.liabilities.hecs} → ${withPlan.liabilities.hecs}`);
});

test('the forecast table splits retired super into pension and accumulation, in future dollars too', () => {
  const run = (realDollars) => engine.project({ asOf: AS_OF, age: 66, balances: { cash: 0, super: 3_000_000 }, settings: { ...retiredSettings(0), retirementAge: 66, realDollars } }, QUIET).rows[1];
  const real = run(true);
  const future = run(false);
  assert.ok(real.superRetirementPhase > 0 && real.superRetirementPhase < real.assets.super);
  const f = 1 + ctx.forecast.assumptions.inflation;
  assert.ok(Math.abs(future.superRetirementPhase - real.superRetirementPhase * f) <= 1,
    `future ${future.superRetirementPhase} vs real ${real.superRetirementPhase}`);
});

// ─── Faults found in the 23 December 2026 end-to-end test ────────────────────

const PLAIN = { monteCarlo: false, suggestions: false };
const DEBTS = [
  { key: 'car', label: 'Car loan', kind: 'loans', balance: 20000, rate: 0.12 },
  { key: 'card', label: 'Card', kind: 'creditCards', balance: 5000, rate: 0.2 },
];
const withDebts = (o = {}) => base({ balances: { cash: 60000, investments: 0, super: 50000, loans: 20000, creditCards: 5000 }, debts: DEBTS, ...o });

test('repayments leave expenses once a debt is cleared', () => {
  const debts = [{ key: 'car', label: 'Car loan', kind: 'loans', balance: 12000, rate: 0.12, minMonthly: 600 }];
  const p = engine.project(base({ balances: { cash: 60000, loans: 12000 }, debts }), PLAIN);
  const infl = 1 + ctx.forecast.assumptions.inflation;
  // $3,200 a month holds the $600 repayment: living costs are $31,200 a year.
  assert.equal(p.rows[1].cashflow.expenses, Math.round(31200 + 7200 / infl));
  // 12,000 at 1% a month and $600 a month is cleared during month 23.
  assert.ok(p.rows[1].liabilities.loans > 0);
  assert.equal(p.rows[2].liabilities.loans, 0);
  assert.equal(p.rows[3].cashflow.expenses, 31200);
});

test('paying debts down faster than the money would earn leaves the member better off', () => {
  const plan = { id: 'd', type: 'pay_down_debt', year: 2026, extraMonthly: 500, strategy: 'avalanche', include: ['car', 'card'] };
  const plain = engine.project(withDebts(), PLAIN);
  const faster = engine.project(withDebts({ events: [plan] }), PLAIN);
  assert.ok(faster.eventDetails.d.interestSaved > 0);
  assert.ok(faster.future.netWorth > plain.future.netWorth, `${faster.future.netWorth} > ${plain.future.netWorth}`);
  // Once both runs are debt free, living costs match.
  assert.equal(faster.rows[8].cashflow.expenses, plain.rows[8].cashflow.expenses);
});

test('the rate on a debt changes the forecast without a Pay down debt event', () => {
  const at = (rate) => engine.project(withDebts({ debts: DEBTS.map((d) => ({ ...d, rate })) }), PLAIN).future.netWorth;
  const worth = [0.02, 0.06, 0.12, 0.25, 0.4].map(at);
  worth.slice(1).forEach((w, i) => assert.ok(w < worth[i], `a higher rate leaves less: ${worth}`));
  // No records behind a balance: the assumed rate and term still clear it.
  assert.equal(engine.project(base(), PLAIN).rows[ctx.forecast.assumptions.otherDebtYears].liabilities.loans, 0);
});

test('repayments never lift expenses above what was entered, and are paid on top of a retirement lifestyle', () => {
  const small = engine.project(base({ balances: { cash: 500000, mortgage: 900000 }, settings: { ...base().settings, monthlyExpenses: 2000 } }), PLAIN);
  assert.ok(small.rows[1].cashflow.expenses <= 24000);
  const near = { ...base().settings, retirementAge: 60, lifestyle: 'custom', retirementSpendMonthly: 4000, monthlyExpenses: 5000 };
  const debts = [{ key: 'm', label: 'Mortgage', kind: 'mortgage', balance: 200000, rate: 0.06, minMonthly: 2000 }];
  const p = engine.project(base({ age: 58, balances: { cash: 100000, super: 900000, mortgage: 200000 }, debts, settings: near }), PLAIN);
  const row = p.rows.find((r) => r.age === 61);
  assert.equal(row.cashflow.expenses, Math.round(48000 + 24000 / (1 + ctx.forecast.assumptions.inflation) ** 3));
  assert.equal(p.rows.at(-1).cashflow.expenses, 48000);
});

test('selling the existing home with its loan ends the mortgage repayments', () => {
  const debts = [{ key: 'm', label: 'Mortgage', kind: 'mortgage', balance: 300000, rate: 0.06, minMonthly: 2000 }];
  const p = engine.project(base({ balances: { cash: 50000, property: 700000, mortgage: 300000 }, debts, settings: { ...base().settings, monthlyExpenses: 4000 },
    events: [{ id: 's', type: 'sell_home', year: 2030, property: 'existing', payOffLoan: true }] }), PLAIN);
  const y = (year) => p.rows.find((r) => r.year === year);
  assert.ok(y(2029).cashflow.expenses > 40000);
  assert.equal(y(2030).cashflow.expenses, 24000);
  assert.equal(y(2030).liabilities.mortgage, 0);
});

test('selling a home bought in the forecast brings rent back and ends its costs', () => {
  const buy = { id: 'h', type: 'buy_home', year: 2028, price: 600000, paymentType: 'cash', region: 'NSW', payingRent: true, currentRent: 2600, councilRates: 2000, homeInsurance: 3000 };
  const sell = { id: 's', type: 'sell_home', year: 2035, property: 'h' };
  const p = engine.project(base({ balances: { cash: 900000 }, settings: { ...base().settings, monthlyExpenses: 5200 }, events: [buy, sell] }), PLAIN);
  const spend = (year) => p.rows.find((r) => r.year === year).cashflow.expenses;
  assert.equal(spend(2027), 62400);
  assert.equal(spend(2030), 62400 - 31200 + 5000);
  assert.equal(spend(2035), 62400);
  assert.equal(spend(2040), 62400);
});

test('an unaffordable purchase is flagged, and later surpluses repay the shortfall first', () => {
  const p = engine.project(base({ balances: { cash: 100000 }, events: [{ id: 'h', type: 'buy_home', title: 'First home', year: 2028, price: 600000, paymentType: 'cash', region: 'NSW' }] }), PLAIN);
  const at = (year) => p.rows.find((r) => r.year === year);
  assert.ok(at(2028).assets.cash < 0);
  assert.equal(p.eventDetails.h.shortfall, -at(2028).assets.cash);
  assert.ok(p.eventDetails.h.upfront > 0, 'the form figures are still there');
  assert.ok(p.warnings.some((w) => w.startsWith('First home in 2028 costs about $')));
  assert.ok(at(2030).assets.cash > at(2028).assets.cash);
  for (const r of p.rows) assert.ok(r.assets.cash >= 0 || r.assets.investments === 0, `no investments while cash is negative (${r.year})`);
});

test('employee shares sold this year count, like every event this year', () => {
  const e = { id: 'q', type: 'equity', grants: [{ type: 'rsu', number: 1000, grantDate: '2020-01-01', vesting: 'all' }], saleDate: '2026-12-15', sharesToSell: 500, salePrice: 10 };
  const plain = engine.project(base(), PLAIN);
  const p = engine.project(base({ events: [e] }), PLAIN);
  assert.ok(p.rows[1].cashflow.income > plain.rows[1].cashflow.income + 2500);
});

test('a sale with nothing to sell says so', () => {
  const p = engine.project(base({ events: [{ id: 's', type: 'sell_home', title: 'Sell a property', year: 2030 }] }), PLAIN);
  assert.equal(p.eventDetails.s.notSold, true);
  assert.ok(p.warnings.some((w) => w.startsWith('Sell a property in 2030 has no effect')));
});

test('future dollars: the summary and the what-if impacts use them too', () => {
  const { engineSummary, summaryFacts } = require('../lib/forecast-summary');
  const today = engine.project(base(), { monteCarlo: false });
  const future = engine.project(base({ settings: { ...base().settings, realDollars: false } }), { monteCarlo: false });
  assert.match(engineSummary(today), /at age 92 in today's dollars/);
  assert.match(engineSummary(future), /at age 92 in future dollars/);
  assert.match(summaryFacts(future)[1], /\(future dollars\)/);
  const f = (1 + ctx.forecast.assumptions.inflation) ** 60;
  future.suggestions.forEach((s, i) => assert.equal(s.impact, Math.round(today.suggestions[i].impact * f)));
});

const oneDebt = (kind, balance, rate, minMonthly) => engine.project(base({
  age: 40, balances: { cash: 50000, super: 200000, [kind]: balance },
  debts: [{ key: 'd', kind, balance, rate, minMonthly }],
  settings: { ...base().settings, monthlyExpenses: 7000, retirementAge: 67, lifestyle: 'same' },
}), PLAIN);

test('a debt cheaper than the assumed rate never takes spending below the expenses entered', () => {
  for (const d of [['loans', 100000, 0.065, 900], ['mortgage', 500000, 0.05, 2450], ['mortgage', 500000, 0.05, null], ['loans', 100000, 0.065, null]]) {
    const spend = oneDebt(...d).rows[1].cashflow.expenses;
    // Repayments are fixed in dollars, so inflation trims them slightly in today's dollars.
    assert.ok(spend > 82900 && spend <= 84000, `${d}: ${spend}`);
  }
  // Once the loan is cleared, only its recorded repayment leaves.
  assert.equal(oneDebt('loans', 100000, 0.065, 900).rows[20].cashflow.expenses, 73200);
});

test('retiring on the same as today does not bring back cleared repayments', () => {
  const p = oneDebt('mortgage', 300000, 0.06, 3300);
  assert.equal(p.rows.find((r) => r.age === 68).cashflow.expenses, 44400);
  assert.equal(p.summary.retirementSpendMonthly, 3700);
  assert.match(p.milestones.find((m) => m.key === 'retirement').detail, /\$3,700 a month/);
});

test('employee shares already sold do not count again', () => {
  const sale = (saleDate) => ({ id: 'q', type: 'equity', grants: [{ type: 'rsu', number: 1000, grantDate: '2020-01-01', vesting: 'all' }], saleDate, sharesToSell: 500, salePrice: 10 });
  const plain = engine.project(base(), PLAIN);
  for (const day of ['2024-05-01', '2026-11-29']) assert.deepEqual(engine.project(base({ events: [sale(day)] }), PLAIN).rows, plain.rows);
});

// ─── Events from an earlier year (HEL-373) ───────────────────────────────────

const NEW_YEAR = '2027-01-05';
const in2027 = (events, o = {}) => engine.project(base({ asOf: NEW_YEAR, ...o, events }), PLAIN);

test('finished events from last year no longer count', () => {
  const plain = in2027([]);
  const done = [
    { id: 'buy', type: 'buy_home', year: 2026, price: 700000, paymentType: 'loan', depositPct: 10, region: 'NSW' },
    { id: 'sell', type: 'sell_home', year: 2026 },
    { id: 'gift', type: 'windfall', year: 2026, amount: 50000, destination: 'cash' },
    { id: 'lump', type: 'education_savings', mode: 'lump', year: 2026, amount: 9000 },
    { id: 'school', type: 'education_savings', mode: 'school', year: 2026, endYear: 2026, feesPerYear: 9000 },
    { id: 'uni', type: 'education_savings', mode: 'university', payUpfront: true, year: 2026, courseYears: 1, feesPerYear: 9000 },
    { id: 'once', type: 'additional_income', frequency: 'one_off', year: 2026, amount: 9000 },
    { id: 'ended', type: 'additional_income', frequency: 'yearly', year: 2026, endYear: 2026, amount: 9000 },
    { id: 'trip', type: 'custom', direction: 'expense', frequency: 'one_off', year: 2026, amount: 9000 },
    { id: 'repeat', type: 'custom', direction: 'expense', year: 2026, repeatYears: 1, amount: 9000 },
    { id: 'old', type: 'equity', year: 2026, amount: 9000 },
    { id: 'shares', type: 'equity', year: 2026, grants: [{ type: 'rsu', number: 1000, grantDate: '2020-01-01', vesting: 'all' }], saleDate: '2026-12-20', sharesToSell: 500, salePrice: 10 },
  ];
  for (const e of done) {
    const p = in2027([e]);
    assert.deepEqual(p.rows, plain.rows, e.id);
    assert.deepEqual(p.eventDetails, { [e.id]: { type: e.type, past: true } }, e.id);
    assert.ok(!p.milestones.some((m) => m.key.startsWith('event:')), e.id);
    assert.deepEqual(p.warnings, plain.warnings, e.id);
  }
});

test('events still running keep their remaining years only', () => {
  // Row 2028 is the first forecast year and stands for 2027, so 18 years from 2026 leaves 17 rows.
  // No HECS-HELP: extra income would clear it sooner and change later take-home pay.
  const input = { balances: { cash: 21000 }, settings: { ...base().settings, monthlyExpenses: 3000 } };
  const plain = in2027([], input);
  const years = (e, key = 'expenses') => in2027([e], input).rows
    .filter((r, i) => r.cashflow[key] !== plain.rows[i].cashflow[key]).map((r) => r.year);
  const span = (e, key) => { const y = years(e, key); return [y[0], y.at(-1), y.length]; };
  assert.deepEqual(span({ id: 'k', type: 'have_kid', year: 2026, costPerYear: 18000, years: 18 }), [2028, 2044, 17]);
  assert.deepEqual(span({ id: 's', type: 'education_savings', mode: 'school', year: 2026, endYear: 2030, feesPerYear: 9000 }), [2028, 2030, 3]);
  assert.deepEqual(span({ id: 'u', type: 'education_savings', mode: 'university', payUpfront: true, year: 2026, courseYears: 4, feesPerYear: 9000 }), [2028, 2030, 3]);
  assert.deepEqual(span({ id: 'c', type: 'custom', direction: 'expense', year: 2026, repeatYears: 5, amount: 5000 }), [2028, 2031, 4]);
  // Ends this year: counts once, like any event dated this year.
  assert.deepEqual(span({ id: 'e', type: 'custom', direction: 'expense', frequency: 'monthly', year: 2026, endYear: 2027, amount: 500 }), [2028, 2028, 1]);
  assert.deepEqual(span({ id: 'r', type: 'additional_income', frequency: 'monthly', year: 2026, endYear: 2032, amount: 2000 }, 'income'), [2028, 2032, 5]);
  assert.equal(years({ id: 'o', type: 'additional_income', frequency: 'monthly', year: 2026, amount: 2000 }, 'income').at(-1), plain.rows.at(-1).year);
});

test('selling a home bought in an earlier year sells the property in the accounts', () => {
  const buy = { id: 'h', type: 'buy_home', year: 2026, price: 600000, paymentType: 'cash' };
  const sell = { id: 's', type: 'sell_home', year: 2030, property: 'h' };
  const p = in2027([buy, sell], { balances: { cash: 20000, property: 620000 } });
  assert.ok(p.eventDetails.s.salePrice > 600000);
  assert.equal(p.rows.find((r) => r.year === 2030).assets.property, 0);
  const soldAll = (balances, b = buy) => in2027([b, sell], { balances }).warnings.some((w) => w.includes('sells all the property in your accounts'));
  assert.equal(soldAll({ cash: 20000, property: 620000 }), false);
  assert.equal(soldAll({ cash: 20000, property: 1500000 }), true);
  // Switching the finished purchase off doesn't break the link, and it still reads as past.
  const off = in2027([{ ...buy, enabled: false }, sell], { balances: { cash: 20000, property: 620000 } });
  assert.ok(off.eventDetails.s.salePrice > 600000);
  assert.deepEqual(off.eventDetails.h, { type: 'buy_home', past: true });
});

test('a debt plan started last year keeps running', () => {
  const plan = (year) => engine.project(withDebts({ asOf: NEW_YEAR, events: [{ id: 'd', type: 'pay_down_debt', year, extraMonthly: 500, strategy: 'avalanche', include: ['car', 'card'] }] }), PLAIN);
  assert.deepEqual(plan(2026).rows, plan(2027).rows);
});
