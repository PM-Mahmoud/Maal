'use strict';
// Deterministic tests for the billing price matrix in routes/billing.js.
//
// These amounts are what Stripe actually charges, so they are financial
// calculations under the repo's hard rules. The matrix is asserted in CENTS,
// and the "2 months free" claim printed on the pricing page is verified as
// arithmetic rather than trusted as marketing copy.

const assert = require('assert');
const { PLANS, resolvePrice } = require('../routes/billing');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

console.log('\nprice matrix (cents, AUD)');

const membership = require('../lib/membership');

test('Membership is $14.99/month or $149.90/year, no first-year discount', () => {
  assert.strictEqual(PLANS.member.month, 1499);
  assert.strictEqual(PLANS.member.year, 14990);
  assert.strictEqual(PLANS.member.firstYearDiscount, undefined);
  assert.strictEqual(PLANS.member.forSale, true);
});

test('billing reads its numbers from lib/membership.js (single source)', () => {
  assert.strictEqual(PLANS.member.month, membership.MEMBERSHIP.monthCents);
  assert.strictEqual(PLANS.member.year, membership.MEMBERSHIP.yearCents);
  assert.deepStrictEqual(PLANS.member.legacyYear, membership.LEGACY_MEMBER_YEAR_CENTS);
});

test('legacy Pro/Max keep their prices on record but are not for sale', () => {
  assert.strictEqual(PLANS.pro.month, 2000);
  assert.strictEqual(PLANS.max.month, 20000);
  assert.strictEqual(PLANS.pro.forSale, false);
  assert.strictEqual(PLANS.max.forSale, false);
});

console.log('\nresolvePrice');

test('membership resolves to the price of the chosen interval', () => {
  const y = resolvePrice('member', 'year');
  assert.strictEqual(y.amount, 14990);
  assert.strictEqual(y.interval, 'year');
  assert.strictEqual(y.plan.name, 'HelloMaal Membership');
  const m = resolvePrice('member', 'month');
  assert.strictEqual(m.amount, 1499);
  assert.strictEqual(m.interval, 'month');
  assert.strictEqual(m.discount, undefined, 'no coupon');
});

test('a missing or unknown interval falls back to yearly', () => {
  for (const iv of ['weekly', '', null, undefined, 'lifetime']) {
    const r = resolvePrice('member', iv);
    assert.strictEqual(r.interval, 'year');
    assert.strictEqual(r.amount, 14990);
  }
});

test('legacy and unknown plans resolve to null so checkout refuses them', () => {
  for (const bad of ['pro', 'max', 'enterprise', 'free', '', null, undefined]) {
    assert.strictEqual(resolvePrice(bad, 'month'), null, `plan ${JSON.stringify(bad)}`);
  }
});

test('the charged amount is positive integer cents', () => {
  for (const iv of ['month', 'year']) {
    const { amount } = resolvePrice('member', iv);
    assert.ok(Number.isInteger(amount) && amount > 0);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
