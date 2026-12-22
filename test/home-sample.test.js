'use strict';

// The homepage pictures use made-up balances but real rules. This checks the
// figures agree with each other and with the HECS and zakat maths the app uses.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { computeHecsRepayment, HECS } = require('../lib/au-constants');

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

// Year by year: 1 June indexation, then the year's compulsory and extra repayments.
function yearsToClear({ balance, income, extraMonthly = 0 }) {
  const rate = HECS.indexationRate ?? 0.028;
  let left = balance;
  let years = 0;
  while (left > 0 && years < 50) {
    left = left * (1 + rate);
    left -= computeHecsRepayment(income, left).annualRepayment + extraMonthly * 12;
    years += 1;
  }
  return years;
}

test('the HECS answer matches the repayment rules', async () => {
  const { hecs } = await load();
  assert.equal(computeHecsRepayment(hecs.income, hecs.balance).annualRepayment, hecs.yearly);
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
  assert.equal(z.REMINDER_DAYS_BEFORE, 7); // the card says 1 February for 8 February
});
