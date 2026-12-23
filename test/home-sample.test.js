'use strict';

// The homepage pictures use made-up balances but real rules. This checks the
// figures agree with each other and with the HECS and zakat maths the app uses.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { computeHecsRepayment, standardDeduction, HECS } = require('../lib/au-constants');

const formula = require('../lib/score-formula');

const load = async () => (await import('../shared/home-sample.mjs')).HOME_SAMPLE;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const tsx = fs.readFileSync(path.join(__dirname, '../client/src/routes/index.tsx'), 'utf8');

test('spending, portfolio and equity add up', async () => {
  const s = await load();
  const spent = sum(s.spending.categories.map((c) => c.amount));
  assert.equal(spent, 2486);
  assert.equal(s.spending.budget - spent, 1014);
  assert.equal(sum(s.portfolio.map((p) => p.amount)), s.assets.investments);
  assert.equal(sum(s.portfolio.map((p) => p.pct)), 100);
  for (const p of s.portfolio) assert.equal(Math.round((p.amount / s.assets.investments) * 100), p.pct);
  assert.equal(s.equity.perQuarter * s.equity.quarters, s.equity.granted);
  assert.ok(tsx.includes('1,500 of 2,400 RSUs vested, 900 still to vest'));
  assert.equal(s.equity.perQuarter * s.equity.vestedQuarters, 1500);
});

// Repayments go by taxable income, so a salary has the standard deduction taken off first, as in the app.
const repaymentOn = (salary, balance) => computeHecsRepayment(salary - standardDeduction(salary), balance).annualRepayment;

// Year by year: 1 June indexation, then the year's compulsory and extra repayments.
function yearsToClear({ balance, income, extraMonthly = 0 }) {
  const rate = HECS.indexationRate ?? 0.028;
  let left = balance;
  let years = 0;
  while (left > 0 && years < 50) {
    left = left * (1 + rate);
    left -= repaymentOn(income, left) + extraMonthly * 12;
    years += 1;
  }
  return years;
}

test('the HECS answer matches the repayment rules', async () => {
  const { hecs } = await load();
  assert.equal(repaymentOn(hecs.income, hecs.balance), hecs.yearly);
  assert.equal(yearsToClear(hecs.extraMonthly ? { ...hecs, extraMonthly: 0 } : hecs), hecs.years);
  assert.equal(yearsToClear(hecs), hecs.yearsWithExtra);
});

test('the zakat card matches the calculator', async () => {
  const s = await load();
  const z = await import('../shared/zakat.mjs');
  const [cash, shares, crypto] = s.zakat.lines;
  const held = s.portfolio[0].amount + s.portfolio[1].amount;
  const r = z.calculateZakat({
    silverPrice: 1.5,
    cash: { items: [{ amount: s.assets.cash }] },
    shares: { items: [{ amount: held }] },
    crypto: { items: [{ amount: s.portfolio[2].amount }] },
  });
  const line = (k) => Math.round(r.lines.find((l) => l.key === k).cents / 100);
  assert.equal(line('cash'), cash.counted);
  assert.equal(line('shares'), shares.counted);
  assert.equal(line('crypto'), crypto.counted);
  assert.equal(Math.round(r.dueCents / 100), s.zakat.total);
  assert.equal(Math.round(sum(s.zakat.lines.map((l) => l.zakat))), s.zakat.total);
  assert.equal(z.REMINDER_DAYS_BEFORE, 7); // sampleDates counts the reminder back from the due date
});

test('the sample score is what the score formula gives this member', async () => {
  const s = await load();
  const facts = {
    ...s.score.member, income: s.hecs.income, working: true, cash: s.assets.cash, investments: s.assets.investments,
    superBalance: s.assets.super, hecs: s.hecs.balance, debt: 0, expenses: s.spending.budget,
  };
  const r = formula.scoreFacts(facts);
  assert.equal(r.score, s.score.total);
  assert.equal(r.score - formula.scoreFacts({ ...facts, will: false }).score, s.score.change);
  assert.deepEqual(
    s.score.parts,
    formula.PART_KEYS.map((k) => ({ name: formula.LABELS[k], points: Math.round(r.parts[k].score) })),
  );
});

test('the will card lists the builder\'s steps', async () => {
  const s = await load();
  const { STEPS } = await import('../shared/estate-will.mjs');
  assert.deepEqual(s.willSteps, STEPS.map((x) => x.label));
});

test('sample dates are always ahead, and the reminder is a week before', async () => {
  const { sampleDates } = await import('../shared/home-sample.mjs');
  assert.deepEqual(sampleDates(new Date(2026, 11, 22)), { zakatDue: '8 February 2027', zakatReminder: '1 February', nextVest: '1 March 2027' });
  // On a vesting day the next one is a quarter away.
  for (const [m, next] of [[0, '1 March 2027'], [1, '1 March 2027'], [2, '1 June 2027'], [7, '1 September 2027'], [10, '1 December 2027'], [11, '1 March 2028']]) {
    assert.equal(sampleDates(new Date(2027, m, 1)).nextVest, next);
  }
});
