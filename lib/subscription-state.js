'use strict';
// lib/subscription-state.js — what a Stripe subscription object means for the
// member: whether it is ending, when it renews, and whether a monthly/yearly
// switch is available or waiting. PURE. Covered by test/subscription-state.test.js.

const membership = require('./membership');

// Statuses that still pay for access. past_due is kept: Stripe is still
// retrying the card, so the member keeps access meanwhile.
const LIVE_STATUSES = Object.freeze(['active', 'trialing', 'past_due']);

// Metadata key on the subscription: the interval already paid for while a
// switch waits for the renewal date.
const SWITCH_FROM = 'switch_from';
// Too close to the renewal to change it safely.
const SWITCH_CUTOFF_SECONDS = 60 * 60;

const firstItem = (sub) => (sub && sub.items && sub.items.data && sub.items.data[0]) || null;
const intervalOf = (sub) => {
  const price = firstItem(sub) && firstItem(sub).price;
  return (price && price.recurring && price.recurring.interval) || null;
};
const metaFrom = (sub) => {
  const from = sub && sub.metadata && sub.metadata[SWITCH_FROM];
  return membership.MEMBERSHIP.intervals.includes(from) ? from : null;
};

/**
 * Set to end. A cancellation made on Stripe's billing page only sets
 * `cancel_at`; one made in the app sets `cancel_at_period_end`.
 */
const isEnding = (sub) => !!(sub && (sub.cancel_at_period_end || sub.cancel_at));

/** Unix seconds when the paid period ends. Newer Stripe API versions keep it on the item. */
const periodEnd = (sub) => (sub && (sub.current_period_end || (firstItem(sub) && firstItem(sub).current_period_end))) || null;

/** The subscription that gives access: one that still pays for it first, newest first. */
function primarySubscription(subs) {
  const live = (s) => (LIVE_STATUSES.includes(s.status) ? 1 : 0);
  return [...(subs || [])].sort((a, b) => live(b) - live(a) || Number(b.created || 0) - Number(a.created || 0))[0] || null;
}

/** The interval the member has paid for while a switch waits, or null. */
function pendingSwitchFrom(sub) {
  const from = sub && sub.status === 'trialing' ? metaFrom(sub) : null;
  return from && from !== intervalOf(sub) ? from : null;
}

/**
 * The interval this member could move to at their next renewal, or null. Only
 * for a healthy membership at today's price: old prices, Pro and Max keep
 * theirs, and one that is ending or past due has to be sorted out first.
 */
function switchTarget(plan, sub) {
  if (String(plan || '').toLowerCase() !== membership.MEMBERSHIP.key || !sub) return null;
  if (!['active', 'trialing'].includes(sub.status) || isEnding(sub)) return null;
  const price = firstItem(sub) && firstItem(sub).price;
  const interval = intervalOf(sub);
  if (!price || !membership.MEMBERSHIP.intervals.includes(interval)) return null;
  if (String(price.currency || '').toLowerCase() !== membership.MEMBERSHIP.currency) return null;
  if (Number(price.unit_amount) !== membership.priceCents(interval)) return null;
  return interval === 'month' ? 'year' : 'month';
}

/**
 * The Stripe update that moves `sub` to the other interval when the time
 * already paid for runs out. Nothing is charged today: Stripe holds the
 * subscription as "trialing" until that date, then charges the new price.
 * Switching back before then is the same update the other way. Null when it
 * can't be done (switchTarget) or the renewal is less than an hour away.
 */
function switchUpdate(plan, sub, productId, nowMs = Date.now()) {
  const to = switchTarget(plan, sub);
  const renewsAt = periodEnd(sub);
  if (!to || !renewsAt || renewsAt - nowMs / 1000 < SWITCH_CUTOFF_SECONDS) return null;
  const paidFor = pendingSwitchFrom(sub) || intervalOf(sub);
  return {
    items: [{
      id: firstItem(sub).id,
      price_data: {
        currency: membership.MEMBERSHIP.currency,
        product: productId,
        unit_amount: membership.priceCents(to),
        recurring: { interval: to },
      },
    }],
    trial_end: renewsAt,
    proration_behavior: 'none',
    metadata: { [SWITCH_FROM]: to === paidFor ? '' : paidFor },
  };
}

module.exports = {
  LIVE_STATUSES, SWITCH_FROM, SWITCH_CUTOFF_SECONDS, isEnding, periodEnd, intervalOf,
  primarySubscription, pendingSwitchFrom, switchTarget, switchUpdate,
};
