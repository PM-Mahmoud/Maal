'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { estimateTax } = require('../lib/tax');
const { computeIncomeTax } = require('../lib/au-constants');

const years = [
  { label: '2025-26', date: new Date(2026, 5, 30), sd: 0, taxAt45k: 4288, hecsStart: 67000, hecsMiddle: 125000, hecsTop: 179286, middlePayment: 8700 },
  { label: '2026-27', date: new Date(2026, 6, 1), sd: 1000, taxAt45k: 4020, hecsStart: 69528, hecsMiddle: 129717, hecsTop: 186050, middlePayment: 9028 },
];

for (const year of years) {
  test(`${year.label} income tax edges and Medicare phase-in`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: year.date });
    // Inputs are TAXABLE amounts: from 2026-27 the $1,000 standard deduction (year.sd)
    // is added back to the profile income so the bracket and Medicare edges stay exact.
    const tax = (taxable) => estimateTax({ annual_income: taxable + year.sd });
    assert.deepEqual(estimateTax({ annual_income: 0 }), { hasData: false });
    assert.equal(tax(18200).incomeTax, 0);
    // At $45k the taxable part is $26,800 at 16% or 15% (ATO resident rates),
    // less a low income tax offset of $700 - 5% x $7,500 = $325.
    assert.equal(tax(45000).incomeTax, year.taxAt45k - 325);
    assert.equal(tax(45010).incomeTax, year.taxAt45k - 325 + 3);
    // No offset is left above $66,667. The next $90,000 is taxed at 30%, then $55,000 at 37%.
    assert.equal(tax(135000).incomeTax, year.taxAt45k + 27000);
    assert.equal(tax(190000).incomeTax, year.taxAt45k + 47350);
    assert.equal(tax(190100).incomeTax, year.taxAt45k + 47395);
    // Repo single-person Medicare thresholds: 10% of the first $1,000
    // above $28,011 is $100. At $36,000 the full 2% is $720.
    assert.equal(tax(28011).medicare, 0);
    assert.equal(tax(29011).medicare, 100);
    assert.equal(tax(36000).medicare, 720);
    assert.equal(tax(45000).takeHome, 45000 + year.sd - (year.taxAt45k - 325) - 900);
    assert.equal(tax(45000).standardDeduction, year.sd);
    assert.equal(tax(45000).taxableIncome, 45000);
  });

  test(`${year.label} marginal HELP repayments and balance cap`, (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: year.date });
    const repayment = (annual_income, hecs_balance = 50000) => estimateTax({ annual_income: annual_income + year.sd, hecs_balance }).hecs; // repayment income = taxable income (deduction not added back)
    assert.equal(repayment(year.hecsStart), 0);
    // $100 above the lower threshold at 15c per dollar = $15.
    assert.equal(repayment(year.hecsStart + 100), 15);
    assert.equal(repayment(year.hecsStart + 100, 9), 9);
    assert.equal(repayment(year.hecsStart + 100, 0), 0);
    // At the second threshold: $58,000 × 15% = $8,700 in FY25/26,
    // or $60,189 × 15% = $9,028.35 in FY26/27, rounded to $9,028.
    assert.equal(repayment(year.hecsMiddle), year.middlePayment);
    assert.equal(repayment(year.hecsMiddle + 100), year.middlePayment + 17);
    // In the top band, take 10% of the full repayment income.
    assert.equal(repayment(year.hecsTop + 10), Math.round((year.hecsTop + 10) * 0.10));
  });
}

// HEL-181: the Home tile (estimateTax) and the advisor and forecast
// (computeIncomeTax) must show the same tax. Totals worked out by hand:
//   2025-26, no standard deduction
//   $30,000:  16% x 11,800 = 1,888 - 700 offset + Medicare 10% x 1,989 = 198.90 -> 1,387
//   $60,000:  4,288 + 30% x 15,000 = 8,788 - 100 offset + 1,200 Medicare -> 9,888
//   $120,000: 4,288 + 30% x 75,000 = 26,788 + 2,400 Medicare -> 29,188
//   2026-27, $1,000 standard deduction
//   $30,000:  15% x 10,800 = 1,620 - 700 offset + Medicare 10% x 989 = 98.90 -> 1,019
//   $60,000:  4,020 + 30% x 14,000 = 8,220 - 115 offset + 1,180 Medicare -> 9,285
//   $120,000: 4,020 + 30% x 74,000 = 26,220 + 2,380 Medicare -> 28,600
for (const [date, totals] of [
  ['2026-06-30', { 30000: 1387, 60000: 9888, 120000: 29188 }],
  ['2026-07-01', { 30000: 1019, 60000: 9285, 120000: 28600 }],
]) {
  test(`estimateTax and computeIncomeTax agree on ${date}`, () => {
    for (const [income, total] of Object.entries(totals)) {
      const home = estimateTax({ annual_income: income }, date);
      const advisor = computeIncomeTax(income, date);
      assert.equal(home.total, total, `estimateTax at $${income}`);
      assert.equal(advisor.totalTax, total, `computeIncomeTax at $${income}`);
      assert.equal(home.incomeTax, advisor.incomeTax);
      assert.equal(home.takeHome, advisor.netIncome);
      assert.equal(home.effectiveRate, advisor.effectiveRate);
    }
  });
}

test('the low income tax offset never makes tax negative', () => {
  // Taxable $20,000: $270 of bracket tax is less than the $700 offset, and Medicare is nil.
  const r = estimateTax({ annual_income: 21000 }, '2026-07-01');
  assert.equal(r.total, 0);
  assert.equal(r.takeHome, 21000);
});
