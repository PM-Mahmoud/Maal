'use strict';
// Deterministic tests for shared/hecs-tracker.mjs (HEL-209): the HECS-HELP
// tracker on the Liabilities page. Rates come from shared/au-constants.json via
// lib/au-constants.js; asOf is always passed in.

const assert = require('node:assert/strict');
const test = require('node:test');
const { getConstants, computeHecsRepayment } = require('../lib/au-constants');

const load = () => import('../shared/hecs-tracker.mjs');
const deps = { getConstants, computeHecsRepayment };

test('1 June boundary: the next indexation is the first 1 June strictly after asOf', async () => {
  const { nextIndexationDate, computeHecsTracker } = await load();
  assert.equal(nextIndexationDate('2026-05-31'), '2026-06-01');
  assert.equal(nextIndexationDate('2026-06-01'), '2027-06-01');
  assert.equal(nextIndexationDate('2026-06-02'), '2027-06-01');
  assert.equal(nextIndexationDate('2026-12-04'), '2027-06-01');

  // Before 1 June, this FY's indexation still applies before the 30 June repayment.
  const before = computeHecsTracker({ ...deps, balance: 1000, income: 80000, asOf: '2026-05-31' });
  assert.equal(before.payoff.fy, '2025-26');
  assert.equal(before.payoff.totalRepaid, 1032); // 1,000 indexed 3.2%
  // On 1 June it has already happened, so only the balance is repaid.
  const on = computeHecsTracker({ ...deps, balance: 1000, income: 80000, asOf: '2026-06-01' });
  assert.equal(on.payoff.fy, '2025-26');
  assert.equal(on.payoff.totalRepaid, 1000);
});

test('FY switch on 1 July: rate, threshold and repayment move to the new FY', async () => {
  const { computeHecsTracker } = await load();
  const june = computeHecsTracker({ ...deps, balance: 20000, income: 68000, asOf: '2026-06-30' });
  assert.equal(june.fy, '2025-26');
  assert.equal(june.indexation.rate, 0.032);
  assert.equal(june.indexation.amount, 640);
  assert.equal(june.indexation.date, '2027-06-01');
  assert.equal(june.repayment.minThreshold, 67000);
  assert.equal(june.repayment.amount, 150); // 15c on $1,000 over $67,000
  assert.equal(june.repayment.band, 'band1');

  const july = computeHecsTracker({ ...deps, balance: 20000, income: 68000, asOf: '2026-07-01' });
  assert.equal(july.fy, '2026-27');
  assert.equal(july.indexation.rate, 0.028);
  assert.equal(july.indexation.amount, 560);
  assert.equal(july.indexation.balanceAfter, 20560);
  assert.equal(july.repayment.minThreshold, 69528);
  assert.equal(july.repayment.amount, 0);
  assert.equal(july.repayment.band, 'below');
});

test('income below the threshold: no compulsory repayment and no payoff', async () => {
  const { computeHecsTracker } = await load();
  const r = computeHecsTracker({ ...deps, balance: 20000, income: 50000, asOf: '2026-12-04' });
  assert.equal(r.repayment.amount, 0);
  assert.equal(r.repayment.band, 'below');
  assert.equal(r.payoff.fy, null);
  assert.equal(r.payoff.years, null);
});

test('10%-of-total band: repayment is 10% of all repayment income above the top boundary', async () => {
  const { computeHecsTracker } = await load();
  const top = computeHecsTracker({ ...deps, balance: 100000, income: 200000, asOf: '2026-12-04' });
  assert.equal(top.repayment.band, 'tenPercent');
  assert.equal(top.repayment.amount, 20000);
  assert.equal(top.repayment.tenPercentAbove, 186050);
  // At the boundary the marginal curve meets 10% of total (continuous).
  const edge = computeHecsTracker({ ...deps, balance: 100000, income: 186050, asOf: '2026-12-04' });
  assert.equal(edge.repayment.band, 'band2');
  assert.equal(edge.repayment.amount, 18605);
});

test('payoff never: repayments below indexation within the 50-year horizon', async () => {
  const { computeHecsTracker, PAYOFF_HORIZON_YEARS } = await load();
  const r = computeHecsTracker({ ...deps, balance: 100000, income: 70000, asOf: '2026-12-04' });
  assert.equal(r.repayment.amount, 71); // 15c on $472
  assert.equal(r.payoff.fy, null);
  assert.equal(r.payoff.horizonYears, PAYOFF_HORIZON_YEARS);
  assert.equal(PAYOFF_HORIZON_YEARS, 50);
});

test('payoff year: indexed each 1 June, repaid each 30 June, rules held flat', async () => {
  const { computeHecsTracker } = await load();
  // FY2026-27: repayment at $100,000 = 15c x $30,472 = $4,571 a year; 2.8% indexation.
  let b = 30000, years = 0;
  while (b > 0) { b = Math.max(0, b * 1.028 - 4571); years++; }
  const flat = computeHecsTracker({ ...deps, balance: 30000, income: 100000, asOf: '2026-12-04' });
  assert.equal(flat.payoff.years, years);
  const endYear = 2027 + years - 1; // first FY ends 30 June 2027
  assert.equal(flat.payoff.fy, `${endYear - 1}-${String(endYear % 100).padStart(2, '0')}`);
  assert.equal(flat.payoff.incomeGrowth, 0);
  // Income growth can only bring the payoff year forward or keep it.
  const grown = computeHecsTracker({ ...deps, balance: 30000, income: 100000, asOf: '2026-12-04', incomeGrowth: 0.03 });
  assert.ok(grown.payoff.years <= flat.payoff.years);
});

test('asOf must be an explicit YYYY-MM-DD date (no hidden clock)', async () => {
  const { computeHecsTracker } = await load();
  assert.throws(() => computeHecsTracker({ ...deps, balance: 1, income: 1 }), /asOf/);
});
