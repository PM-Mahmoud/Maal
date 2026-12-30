'use strict';
// Deterministic tests for lib/score-formula.js, the one HelloMaal Score formula.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const F = require('../lib/score-formula');
const { getConstants } = require('../lib/au-constants');

const near = (actual, expected, by = 0.05) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not within ${by} of ${expected}`);

// A complete member; each test changes only what it is about.
const base = {
  age: 38, income: 120000, working: true, cash: 20000, expenses: 7500, investments: 0, property: 900000, other: 0,
  superBalance: 140000, homeLoan: 450000, hecs: 0, debt: 0, cardCarried: 0,
  incomeProtection: true, lifeCover: true, will: false, attorney: false,
};
const score = (over) => F.scoreFacts({ ...base, ...over });
const part = (key, over) => score(over).parts[key].score;

test('weights add up to 100% and match the agreed split', () => {
  assert.deepEqual(F.WEIGHTS, { savings: 0.30, debt: 0.20, super: 0.20, wealth: 0.15, protection: 0.15 });
  near(Object.values(F.WEIGHTS).reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.equal(Object.values(F.PROTECTION_POINTS).reduce((a, b) => a + b, 0), 100);
});

test('the figures built in for the browser match the reviewed constants', () => {
  const c = getConstants(new Date(2026, 11, 22));
  assert.deepEqual(F.DEFAULTS, {
    asfaSingle: c.asfa.comfortableSingle, asfaCouple: c.asfa.comfortableCouple, sgRate: c.super.sgRate, concessionalCap: c.super.concessionalCap,
    hecs: (({ minThreshold, band1To, band1Rate, band2Rate, tenPercentAbove, topRate }) => ({ minThreshold, band1To, band1Rate, band2Rate, tenPercentAbove, topRate, standardDeduction: c.standardDeduction.amount }))(c.hecs),
  });
});

test('worked example: homeowner, 38, $120k, $450k loan', () => {
  const r = score();
  // Liquidity: 20,000 / 7,500 = 2.67 months → 45 + (1.67/2) × 35 = 74.2
  near(r.parts.savings.score, 74.17);
  // Debt: repayments on $450k at 6% over 25 years = $34,792 = 29% of income → 61.6 + load 100, halved
  near(r.parts.debt.repayments, 34792, 5);
  near(r.parts.debt.score, 81, 0.1);
  assert.equal(r.parts.super.score, 100);
  // Wealth: 20 + 140 + 900 − 450 = $610k, well over 2.4 × the median
  assert.equal(r.parts.wealth.netWorth, 610000);
  assert.equal(r.parts.wealth.score, 100);
  // Protection: income 45 + life 25 of 100
  assert.equal(r.parts.protection.score, 70);
  // 74.17×.3 + 81×.2 + 100×.2 + 100×.15 + 70×.15 = 83.95
  assert.equal(r.score, 84);
  assert.equal(r.capped, false);
});

test('liquidity points follow the stated curve', () => {
  const at = (months) => part('savings', { cash: months * 7500 });
  assert.equal(at(0), 0);
  near(at(0.5), 30);
  near(at(1), 45);
  near(at(3), 80);
  assert.equal(at(6), 100);
  assert.equal(at(12), 100);
});

test('shares count at half value and only up to three months', () => {
  assert.equal(score({ cash: 7500, investments: 15000 }).parts.savings.months, 2);
  assert.equal(score({ cash: 0, investments: 1e6 }).parts.savings.months, 3);
  // They never take away from cash.
  assert.equal(score({ cash: 37500, investments: 1e6 }).parts.savings.months, 5);
});

test('spending share is a third of liquidity when it is known', () => {
  near(part('savings', { cash: 45000, spendShare: 1 }), (100 * 2 + 50) / 3);
  assert.equal(part('savings', { cash: 45000, spendShare: 0.7 }), 100);
  assert.equal(part('savings', { cash: 45000, spendShare: null }), 100);
});

test('the same home loan scores the same however it is recorded, and size alone does not zero the part', () => {
  assert.ok(part('debt', { homeLoan: 850000 }) >= 45);
  assert.equal(part('debt', { homeLoan: 0 }), 100);
});

test('carried card debt weighs more than other debt', () => {
  assert.ok(part('debt', { homeLoan: 0, debt: 12000, cardCarried: 12000 }) < part('debt', { homeLoan: 0, debt: 12000, cardCarried: 0 }));
});

test('HECS-HELP: the balance comes off net worth, the yearly repayment joins the debt part', () => {
  assert.equal(score({ hecs: 50000 }).parts.wealth.netWorth, 560000);
  // $120,000 a year: less the $1,000 standard deduction, 15% of what is over $69,528 = $7,421.
  const r = score({ hecs: 50000 }).parts.debt;
  assert.equal(r.hecsRepayments, 7421);
  near(r.repaymentShare - score().parts.debt.repaymentShare, 7421 / 120000, 0.0001);
  assert.ok(r.score < part('debt'));
  // A bigger balance on the same income changes nothing here.
  assert.equal(part('debt', { hecs: 200000 }), r.score);
  assert.equal(r.load, score().parts.debt.load);
  // The last of the balance is all that can be repaid.
  assert.equal(score({ hecs: 1000 }).parts.debt.hecsRepayments, 1000);
  // Under the threshold, or not working, nothing is due.
  assert.equal(part('debt', { hecs: 50000, income: 69528 }), part('debt', { income: 69528 }));
  assert.equal(F.scoreParts({ age: 30, income: 0, noIncome: true, debt: 0, hecs: 50000 }).debt.score, 100);
});

test('a partner’s HECS-HELP is repaid from the partner’s income', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const d = accountDetail({ debts: [{ kind: 'hecs', balance: 50000, owner: 'partner' }, { kind: 'hecs', balance: 9000, owner: 'me' }] });
  assert.deepEqual([d.hecs, d.partnerHecs], [59000, 50000]);
  const paid = (over) => score({ hecs: 50000, partnerHecs: 50000, ...over }).parts.debt.hecsRepayments;
  assert.equal(paid({ partnerIncome: 50000 }), 0);
  assert.equal(paid({ income: 40000, partnerIncome: 120000 }), 7421);
  assert.equal(paid({ hecs: 59000, partnerIncome: 120000 }), 7421 * 2);
});

test('HECS-HELP repayments match the reviewed calculator', () => {
  const { computeHecsRepayment } = require('../lib/au-constants');
  const on = new Date(2026, 11, 22);
  for (let income = 0; income <= 260000; income += 1777) {
    for (const balance of [0, 900, 18200, 200000]) {
      assert.equal(F.hecsRepayment(income, balance, F.DEFAULTS.hecs), computeHecsRepayment(income, balance, on).annualRepayment, `${income} ${balance}`);
    }
  }
  assert.equal(F.hecsRepayment(86380, 200000, F.DEFAULTS.hecs), 2528);
});

test('super: today’s dollars, close to ASFA’s own on-track balances', () => {
  // ASFA's comfortable goal is reached at 67 from its published on-track balance.
  const k = { ...F.DEFAULTS };
  // No contributions, no growth years left: only the balance counts.
  assert.equal(F.scoreFacts({ ...base, age: 67, superBalance: 315000 }).parts.super.score, 50);
  // One year from 67: balance grows by real return, plus a year of net contributions.
  const real = 1.0575 / 1.0275 - 1;
  const yearly = 100000 * 0.12 * 0.85 - 600;
  near(F.superAt67({ age: 66, income: 100000, superBalance: 500000 }, k), (500000 + yearly / 2) * (1 + real) + yearly / 2, 0.01);
  // Before-tax contributions stop at the concessional cap.
  assert.equal(F.superAt67({ age: 60, income: 100000, superBalance: 0, salarySacrifice: 20500 }, k), F.superAt67({ age: 60, income: 100000, superBalance: 0, salarySacrifice: 90000 }, k));
});

test('retirees are judged on a goal that shrinks towards 92, and are not marked 0', () => {
  const r = score({ age: 70, income: 45000, working: false, homeLoan: 0, superBalance: 554400 });
  assert.equal(Math.round(r.parts.super.goal), 554400); // 630,000 × 22/25
  assert.equal(r.parts.super.score, 100);
  assert.equal(r.parts.wealth.growth, null);
});

test('wealth: the ABS median for the age scores 65', () => {
  const median = F.wealthMedian(45, false);
  near(median, (272 - 46.1) * 1000 * (103.64 / 80.32), 1);
  near(F.scoreParts({ age: 45, debt: 0, superBalance: 0, cash: median }).wealth.score, 65);
  assert.ok(F.wealthMedian(45, true) > median);
  // Couple figures only when both partners' money is counted.
  assert.equal(score({ couple: true }).parts.wealth.median, F.wealthMedian(38, false));
  assert.equal(score({ couple: true, householdMoney: true }).parts.wealth.median, F.wealthMedian(38, true));
});

test('protection checks apply to the member’s situation', () => {
  const single = { homeLoan: 0, dependants: 0, couple: false, incomeProtection: true, lifeCover: null, will: true, attorney: true };
  assert.equal(part('protection', single), 100); // life cover isn't asked of someone nobody relies on
  assert.equal(part('protection', { ...single, dependants: 1 }), null); // now it is, and it's unanswered
  // Cover already held keeps counting after the home loan is paid off.
  assert.equal(part('protection', { ...single, lifeCover: true, will: false }), part('protection', { ...single, homeLoan: 1000, lifeCover: true, will: false }));
  near(part('protection', { ...single, dependants: 1, lifeCover: false }), 75);
});

test('answering only the favourable questions earns nothing', () => {
  assert.equal(part('protection', { incomeProtection: true, lifeCover: null, will: null, attorney: null }), null);
});

test('missing data is left out, never scored', () => {
  const none = F.scoreFacts({});
  assert.equal(none.score, null);
  assert.deepEqual(none.measured, []);
  // Without cash or debt there's no score, whatever else is known.
  assert.equal(score({ cash: null }).score, null);
  assert.equal(score({ debt: null }).score, null);
  // Unknown cash leaves wealth out too: net worth without it would be a false low.
  assert.equal(part('wealth', { cash: null }), null);
  // Without protection the other four are rescaled to 85%.
  const r = score({ will: null });
  assert.equal(r.measured.length, 4);
  assert.equal(r.score, Math.round((74.1667 * 0.3 + 81 * 0.2 + 100 * 0.2 + 100 * 0.15) / 0.85));
  near(Object.values(F.shares(r.parts)).reduce((a, b) => a + b, 0), 1, 1e-9);
  assert.equal(F.shares(r.parts).protection, 0);
});

test('net worth waits for super, so a missing fund is never read as $0', () => {
  assert.equal(part('wealth', { superBalance: null }), null);
  assert.ok(part('wealth', { superBalance: 0 }) > 0);
});

test('someone without their own income is judged on the household’s', () => {
  const home = { income: 0, noIncome: true, working: false, homeLoan: 400000 };
  assert.equal(part('debt', home), null); // owes money, nothing to compare it with
  const shared = score({ ...home, partnerIncome: 120000 });
  assert.equal(shared.parts.debt.score, part('debt', { homeLoan: 400000 }));
  assert.notEqual(shared.score, null);
});

test('a recorded $0 is data', () => {
  assert.equal(part('savings', { cash: 0 }), 0);
  assert.equal(part('debt', { homeLoan: 0, debt: 0 }), 100);
});

test('under two weeks of expenses holds the score at 64', () => {
  const r = score({ cash: 3000, homeLoan: 0, will: true, attorney: true });
  assert.equal(r.score, 64);
  assert.equal(r.capped, true);
  assert.ok(F.combine(r.parts) > 64);
  // It only ever holds a score down.
  assert.equal(score({ cash: 0, superBalance: 0, property: 0, homeLoan: 0, debt: 90000 }).capped, false);
});

test('better facts never lower the score, worse facts never raise it', () => {
  const steps = [0, 500, 2000, 7000, 15000, 40000, 90000];
  const rising = (key, over = {}) => steps.map((v) => score({ homeLoan: 300000, ...over, [key]: v }).score);
  for (const key of ['cash', 'superBalance', 'property', 'investments', 'salarySacrifice']) {
    rising(key).forEach((v, i, all) => assert.ok(i === 0 || v >= all[i - 1], `${key} ${all}`));
  }
  for (const key of ['debt', 'homeLoan', 'hecs']) {
    rising(key).forEach((v, i, all) => assert.ok(i === 0 || v <= all[i - 1], `${key} ${all}`));
  }
});

test('odd input never gives NaN', () => {
  for (const bad of [undefined, null, '', 'abc', NaN, Infinity, -5]) {
    for (const key of Object.keys(base)) {
      const r = F.scoreFacts({ ...base, [key]: bad });
      assert.ok(r.score === null || (Number.isInteger(r.score) && r.score >= 0 && r.score <= 100), `${key}=${bad} gave ${r.score}`);
    }
  }
});

test('the browser runs the same file', () => {
  const win = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../lib/score-formula'), 'utf8'), { self: win });
  assert.equal(win.HMScoreFormula.scoreFacts(base).score, score().score);
});

test('every part has a plain name and its finance term', () => {
  assert.deepEqual(Object.keys(F.LABELS), F.PART_KEYS);
  assert.deepEqual(Object.keys(F.TERMS), F.PART_KEYS);
});
