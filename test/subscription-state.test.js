'use strict';
// lib/subscription-state.js: ending, renewal date and the monthly/yearly switch.

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  isEnding, periodEnd, primarySubscription, pendingSwitchFrom, switchTarget, switchUpdate,
} = require('../lib/subscription-state');

const NOW = Date.UTC(2026, 11, 24);
const RENEWS = NOW / 1000 + 20 * 86400;
const sub = (interval = 'month', over = {}) => ({
  id: 'sub_1', status: 'active', metadata: {},
  items: { data: [{ id: 'si_1', current_period_end: RENEWS, price: { currency: 'aud', unit_amount: interval === 'month' ? 1499 : 14990, recurring: { interval } } }] },
  ...over,
});

test('a cancellation made on Stripe’s billing page (cancel_at only) counts as ending', () => {
  assert.equal(isEnding(sub('month', { cancel_at_period_end: false, cancel_at: RENEWS })), true);
  assert.equal(isEnding(sub('month', { cancel_at_period_end: true })), true);
  assert.equal(isEnding(sub('month', { cancel_at_period_end: false, cancel_at: null })), false);
  assert.equal(isEnding(null), false);
});

test('the renewal date is read from the subscription or its item', () => {
  assert.equal(periodEnd(sub()), RENEWS);
  assert.equal(periodEnd({ current_period_end: 5 }), 5);
  assert.equal(periodEnd(null), null);
});

test('the primary subscription is one that pays for access, newest first', () => {
  const subs = [{ id: 'old', status: 'active', created: 1 }, { id: 'new', status: 'active', created: 2 }, { id: 'unpaid', status: 'incomplete', created: 3 }];
  assert.equal(primarySubscription(subs).id, 'new');
  assert.equal(subs[0].id, 'old', 'the list is not reordered');
  assert.equal(primarySubscription([]), null);
});

test('only a healthy membership at today’s price can switch', () => {
  assert.equal(switchTarget('member', sub('month')), 'year');
  assert.equal(switchTarget('member', sub('year')), 'month');
  const oldPrice = sub('year');
  oldPrice.items.data[0].price.unit_amount = 4999;
  assert.equal(switchTarget('member', oldPrice), null, 'the old $49.99 a year is kept, not switched');
  assert.equal(switchTarget('pro', sub('month')), null);
  assert.equal(switchTarget('member', sub('month', { cancel_at: RENEWS })), null);
  assert.equal(switchTarget('member', sub('month', { status: 'past_due' })), null);
  assert.equal(switchTarget('member', null), null);
});

test('monthly to yearly: free until the renewal date, then $149.90 a year', () => {
  assert.deepEqual(switchUpdate('member', sub('month'), 'prod_1', NOW), {
    items: [{ id: 'si_1', price_data: { currency: 'aud', product: 'prod_1', unit_amount: 14990, recurring: { interval: 'year' } } }],
    trial_end: RENEWS,
    proration_behavior: 'none',
    metadata: { switch_from: 'month' },
  });
});

test('switching back before the renewal restores the old price and clears the marker', () => {
  const waiting = sub('year', { status: 'trialing', metadata: { switch_from: 'month' } });
  assert.equal(pendingSwitchFrom(waiting), 'month');
  const undo = switchUpdate('member', waiting, 'prod_1', NOW);
  assert.equal(undo.items[0].price_data.unit_amount, 1499);
  assert.equal(undo.trial_end, RENEWS);
  assert.deepEqual(undo.metadata, { switch_from: '' });
});

test('a switch stops waiting once the renewal has been paid', () => {
  const renewed = sub('year', { status: 'active', metadata: { switch_from: 'month' } });
  assert.equal(pendingSwitchFrom(renewed), null);
  assert.deepEqual(switchUpdate('member', renewed, 'prod_1', NOW).metadata, { switch_from: 'year' }, 'and a later switch starts from yearly');
});

test('no switch in the last hour before the renewal', () => {
  assert.equal(switchUpdate('member', sub('month'), 'prod_1', (RENEWS - 60) * 1000), null);
});
