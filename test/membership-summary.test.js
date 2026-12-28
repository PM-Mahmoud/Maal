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
  assert.deepStrictEqual(membershipSummary({ plan: 'free' }), { paid: false, plan: null, legacy: false, memberSince: null, renewsOn: null, endsOn: null, price: null, interval: null, paymentMethod: null, pastDue: false, hasBilling: false, endedOn: null, switchTo: null, switchingTo: null });
});
test('member with a Stripe subscription', () => {
  const s = membershipSummary({ plan: 'member', sub: { start_date: NOV14_2026, items: { data: [{ current_period_end: NOV14_2027 }] }, default_payment_method: { card: { brand: 'visa', last4: '4242' } } } });
  assert.deepStrictEqual(s, { paid: true, plan: 'HelloMaal Membership · Annual', legacy: false, memberSince: '14 November 2026', renewsOn: '14 November 2027', endsOn: null, price: null, interval: null, paymentMethod: 'Visa ending 4242', pastDue: false, hasBilling: false, endedOn: null, switchTo: null, switchingTo: null });
});
test('cancelling: ends on, no renewal; customer card used as fallback', () => {
  const s = membershipSummary({ plan: 'pro', sub: { start_date: NOV14_2026, current_period_end: NOV14_2027, cancel_at_period_end: true, default_payment_method: null }, customerPm: { card: { brand: 'mastercard', last4: '1111' } } });
  assert.strictEqual(s.plan, 'HelloMaal Pro');
  assert.strictEqual(s.legacy, true);
  assert.strictEqual(s.renewsOn, null);
  assert.strictEqual(s.endsOn, '14 November 2027');
  assert.strictEqual(s.paymentMethod, 'Mastercard ending 1111');
});
test('paid without Stripe (local demo): plan only, no invented dates', () => {
  assert.deepStrictEqual(membershipSummary({ plan: 'member' }), { paid: true, plan: 'HelloMaal Membership · Annual', legacy: false, memberSince: null, renewsOn: null, endsOn: null, price: null, interval: null, paymentMethod: null, pastDue: false, hasBilling: false, endedOn: null, switchTo: null, switchingTo: null });
});
test('legacy Pro on a yearly Stripe price reads "HelloMaal Pro · Annual"; monthly reads Monthly', () => {
  const yearly = { start_date: NOV14_2026, current_period_end: NOV14_2027, items: { data: [{ price: { recurring: { interval: 'year' } } }] } };
  assert.strictEqual(membershipSummary({ plan: 'pro', sub: yearly }).plan, 'HelloMaal Pro · Annual');
  const monthly = { ...yearly, items: { data: [{ price: { recurring: { interval: 'month' } } }] } };
  assert.strictEqual(membershipSummary({ plan: 'max', sub: monthly }).plan, 'HelloMaal Max · Monthly');
});
test('monthly member: price and interval come from the Stripe price (AUD only)', () => {
  const monthly = { start_date: NOV14_2026, items: { data: [{ current_period_end: NOV14_2027, price: { unit_amount: 1499, currency: 'aud', recurring: { interval: 'month' } } }] } };
  const s = membershipSummary({ plan: 'member', sub: monthly });
  assert.strictEqual(s.plan, 'HelloMaal Membership · Monthly');
  assert.strictEqual(s.price, '$14.99');
  assert.strictEqual(s.interval, 'month');
  const usd = { items: { data: [{ price: { unit_amount: 1499, currency: 'usd', recurring: { interval: 'month' } } }] } };
  assert.strictEqual(membershipSummary({ plan: 'member', sub: usd }).price, null);
});
test('a failed renewal payment is flagged; a customer on file enables Manage billing', () => {
  const s = membershipSummary({ plan: 'member', sub: { status: 'past_due', current_period_end: NOV14_2027 }, hasCustomer: true });
  assert.strictEqual(s.pastDue, true);
  assert.strictEqual(s.hasBilling, true);
  assert.strictEqual(membershipSummary({ plan: 'member', sub: { status: 'active' } }).pastDue, false);
});

const membership = (interval, over = {}) => ({
  status: 'active', start_date: NOV14_2026, metadata: {},
  items: { data: [{ id: 'si_1', current_period_end: NOV14_2027, price: { unit_amount: interval === 'month' ? 1499 : 14990, currency: 'aud', recurring: { interval } } }] },
  ...over,
});
test('cancelled on Stripe’s billing page (cancel_at only): ends on that date, no renewal', () => {
  const s = membershipSummary({ plan: 'member', sub: membership('year', { cancel_at_period_end: false, cancel_at: NOV14_2027 }) });
  assert.strictEqual(s.renewsOn, null);
  assert.strictEqual(s.endsOn, '14 November 2027');
  assert.strictEqual(s.switchTo, null);
});
test('a waiting switch: the plan is what they have paid for, the price is what renews', () => {
  assert.strictEqual(membershipSummary({ plan: 'member', sub: membership('month') }).switchTo, 'year');
  const s = membershipSummary({ plan: 'member', sub: membership('year', { status: 'trialing', metadata: { switch_from: 'month' } }) });
  assert.strictEqual(s.plan, 'HelloMaal Membership · Monthly');
  assert.strictEqual(s.price, '$149.90');
  assert.strictEqual(s.renewsOn, '14 November 2027');
  assert.strictEqual(s.switchingTo, 'year');
  assert.strictEqual(s.switchTo, 'month');
});
test('a past member sees the day their membership ended, latest first', () => {
  const past = [{ status: 'canceled', ended_at: NOV14_2026 }, { status: 'canceled', ended_at: NOV14_2027 }, { status: 'incomplete_expired', ended_at: null }];
  assert.strictEqual(membershipSummary({ plan: 'free', hasCustomer: true, past }).endedOn, '14 November 2027');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
