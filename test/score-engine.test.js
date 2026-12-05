'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { scoreDebtRatio, scoreSavingsRate, scoreInsurance } = require('../lib/score-engine');

test('consumer debt score includes both HELP and other debt at band edges', () => {
  assert.equal(scoreDebtRatio(100000, 8000, 2000), 20);
  assert.equal(scoreDebtRatio(100000, 15000, 5000), 14);
  assert.equal(scoreDebtRatio(100000, 15000, 15000), 8);
  assert.equal(scoreDebtRatio(100000, 30000, 20000), 2);
});

test('savings points use monthly gross income and cap at 15 points', () => {
  assert.equal(scoreSavingsRate(120000, -100), 0);
  assert.equal(scoreSavingsRate(120000, 500), 3);
  assert.equal(scoreSavingsRate(120000, 1000), 7);
  assert.equal(scoreSavingsRate(120000, 2000), 15);
  assert.equal(scoreSavingsRate(120000, 3000), 15);
});

test('insurance scoring handles each supported coverage level', () => {
  assert.equal(scoreInsurance('full'), 10);
  assert.equal(scoreInsurance('partial'), 5);
  assert.equal(scoreInsurance('none'), 0);
});

// HEL-209: the HECS-HELP recommendation reads the FY-keyed indexation rate
// (shared/au-constants.json) instead of a hard-coded 3.8%, and stays neutral.
test('HECS-HELP recommendation uses the FY indexation rate and neutral wording', () => {
  const { computeScore } = require('../lib/score-engine');
  const { getConstants, computeHecsRepayment } = require('../lib/au-constants');
  const base = { annualIncome: 150000, hecsBalance: 160000, age: 30, superBalance: 0, monthlySavings: 0 };
  const cases = [
    { asOf: '2026-06-30', fy: '2025-26', rate: 0.032 },
    { asOf: '2026-07-01', fy: '2026-27', rate: 0.028 },
  ];
  for (const c of cases) {
    assert.equal(getConstants(c.asOf).hecs.indexationRate, c.rate);
    const { recommendations } = computeScore({ ...base, asOf: c.asOf });
    const rec = recommendations.find((r) => /HECS-HELP/.test(r.title));
    assert.ok(rec, `HECS-HELP recommendation present for ${c.asOf}`);
    const indexed = Math.round(160000 * c.rate).toLocaleString('en-AU');
    const repay = computeHecsRepayment(150000, 160000, c.asOf).annualRepayment.toLocaleString('en-AU');
    assert.ok(rec.detail.includes(`${(c.rate * 100).toFixed(1)}% rate for FY${c.fy}`), rec.detail);
    assert.ok(rec.detail.includes(`$${indexed}`), rec.detail);
    assert.ok(rec.detail.includes(`$${repay}`), rec.detail);
    assert.ok(!rec.detail.includes('$('), 'no stray $( typo');
    assert.ok(!/beats|should|consider/i.test(rec.title + rec.detail), 'neutral, education-only wording');
  }
});
