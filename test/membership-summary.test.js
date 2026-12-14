'use strict';
// test/membership-summary.test.js — Settings → Membership card values
// (lib/membership-summary.js). Pure.

const assert = require('assert');
const { membershipSummary, auDate } = require('../lib/membership-summary');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

const NOV14_2026 = Date.UTC(2026, 10, 14, 1) / 1000;
const NOV14_2027 = Date.UTC(2027, 10, 14, 1) / 1000;

console.log('\nmembership summary');
test('auDate prints Sydney dates', () => {
  assert.strictEqual(auDate(NOV14_2026), '14 November 2026');
  assert.strictEqual(auDate(Date.UTC(2026, 11, 31, 14) / 1000), '1 January 2027', 'after 1pm UTC on 31 Dec it is 1 Jan in Sydney');
  assert.strictEqual(auDate(null), null);
});
test('free or trial: nothing to show', () => {
  assert.deepStrictEqual(membershipSummary({ plan: 'free' }), { paid: false, plan: null, memberSince: null, renewsOn: null, endsOn: null, paymentMethod: null });
});
test('member with a Stripe subscription', () => {
  const s = membershipSummary({ plan: 'member', sub: { start_date: NOV14_2026, items: { data: [{ current_period_end: NOV14_2027 }] }, default_payment_method: { card: { brand: 'visa', last4: '4242' } } } });
  assert.deepStrictEqual(s, { paid: true, plan: 'HelloMaal Membership · Annual', memberSince: '14 November 2026', renewsOn: '14 November 2027', endsOn: null, paymentMethod: 'Visa ending 4242' });
});
test('cancelling: ends on, no renewal; customer card used as fallback', () => {
  const s = membershipSummary({ plan: 'pro', sub: { start_date: NOV14_2026, current_period_end: NOV14_2027, cancel_at_period_end: true, default_payment_method: null }, customerPm: { card: { brand: 'mastercard', last4: '1111' } } });
  assert.strictEqual(s.plan, 'Pro (legacy plan)');
  assert.strictEqual(s.renewsOn, null);
  assert.strictEqual(s.endsOn, '14 November 2027');
  assert.strictEqual(s.paymentMethod, 'Mastercard ending 1111');
});
test('paid without Stripe (local demo): plan only, no invented dates', () => {
  assert.deepStrictEqual(membershipSummary({ plan: 'member' }), { paid: true, plan: 'HelloMaal Membership · Annual', memberSince: null, renewsOn: null, endsOn: null, paymentMethod: null });
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
