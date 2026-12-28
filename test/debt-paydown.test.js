'use strict';
// Deterministic tests for the Pay down debt schedule (lib/debt-paydown.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const dp = require('../lib/debt-paydown');

const debts = dp.prepareDebts([
  { key: 'car', label: 'Car loan', kind: 'loans', balance: 12400, rate: 0.079 },
  { key: 'card', label: 'Credit card', kind: 'creditCards', balance: 3000, rate: 0.2 },
  { key: 'hecs', label: 'HECS-HELP', kind: 'hecs', balance: 18200 },
], { otherYears: 5 });

test('minimums come from the assumed term when the record has none', () => {
  const car = debts.find((d) => d.key === 'car');
  // Cheaper than the assumed rate: today's repayment is the typical one, so it clears sooner.
  assert.equal(car.min, dp.amortised(12400, 0.12, 5));
  assert.equal(car.usual, car.min);
  // Dearer: the repayment has to rise to clear it in time.
  const card = debts.find((d) => d.key === 'card');
  assert.equal(card.min, dp.amortised(3000, 0.2, 5));
  assert.ok(card.min > card.usual);
  assert.equal(debts.find((d) => d.key === 'hecs').min, 0);
  assert.equal(dp.prepareDebts([{ key: 'x', kind: 'loans', balance: 1000, rate: 0.1, minMonthly: 50 }])[0].min, 50);
});

test('avalanche pays the highest rate first, snowball the smallest balance', () => {
  assert.deepEqual(dp.payoffOrder(debts, 'avalanche', 0.028), ['card', 'car', 'hecs']);
  assert.deepEqual(dp.payoffOrder(debts, 'snowball', 0.028), ['card', 'car', 'hecs']);
  const two = debts.filter((d) => d.key !== 'card');
  const big = dp.prepareDebts([{ key: 'a', kind: 'loans', balance: 20000, rate: 0.15 }, { key: 'b', kind: 'loans', balance: 5000, rate: 0.05 }]);
  assert.deepEqual(dp.payoffOrder(big, 'avalanche'), ['a', 'b']);
  assert.deepEqual(dp.payoffOrder(big, 'snowball'), ['b', 'a']);
  assert.deepEqual(dp.payoffOrder(two, 'avalanche', 0.028), ['car', 'hecs']);
});

test('extra repayments clear debts sooner and save interest; minimums roll on', () => {
  const opts = { debts, include: ['car', 'card', 'hecs'], asOf: '2026-12-14', startYear: 2027, strategy: 'avalanche', hecsIndexation: 0.028, hecsRepayment: () => 3000 };
  const plan = dp.paydownPlan({ ...opts, extraMonthly: 300 });
  const none = dp.paydownPlan({ ...opts, extraMonthly: 0 });
  assert.ok(plan.debtFreeYear < none.debtFreeYear, `${plan.debtFreeYear} < ${none.debtFreeYear}`);
  assert.ok(plan.interestSaved > 0);
  assert.equal(none.interestSaved, 0);
  assert.deepEqual(plan.debts.map((d) => d.key), ['card', 'car', 'hecs']);
  const card = plan.debts.find((d) => d.key === 'card');
  const car = plan.debts.find((d) => d.key === 'car');
  assert.ok(card.paidOffYear <= car.paidOffYear);
  // Cash out each year is the extra only (minimums already sit in expenses).
  assert.equal(plan.schedule.years[1].extraPaid, 300 * 12);
  const cleared = plan.schedule.allClearedMonth;
  for (const y of plan.schedule.years) if ((y.t - 1) * 12 > cleared) assert.equal(y.extraPaid, 0);
  assert.ok(plan.schedule.years.at(-1).extraPaid < 300 * 12);
});

test('HECS-HELP is indexed each June and repaid through tax', () => {
  const only = dp.prepareDebts([{ key: 'h', kind: 'hecs', balance: 10000 }]);
  const s = dp.schedule({ debts: only, include: ['h'], startCalendarMonth: 6, hecsIndexation: 0.03, hecsRepayment: () => 0, maxMonths: 12 });
  // July start: indexation lands in June, the 12th month.
  assert.equal(Math.round(s.years[0].balances.h), 10300);
  const paid = dp.schedule({ debts: only, include: ['h'], startCalendarMonth: 6, hecsIndexation: 0, hecsRepayment: () => 4000, maxMonths: 48 });
  assert.equal(Math.round(paid.years[0].balances.h), 6000);
  assert.equal(paid.debts[0].paidOffMonth, 35);
});

test('a recorded minimum that never clears the debt falls back to the assumed term', () => {
  const [d] = dp.prepareDebts([{ key: 'c', kind: 'creditCards', balance: 20000, rate: 0.25, minMonthly: 300 }], { otherYears: 5 });
  assert.ok(d.min > 20000 * 0.25 / 12);
});

test('each year records what was really paid, including the last part payment', () => {
  const debts = dp.prepareDebts([{ key: 'c', kind: 'loans', balance: 1000, rate: 0.0001, minMonthly: 300 }]);
  const s = dp.schedule({ debts });
  assert.ok(Math.abs(s.years[0].paid.c - 1000) < 1);
  assert.equal(s.years[0].balances.c, 0);
});
