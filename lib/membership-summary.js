'use strict';
// lib/membership-summary.js — the Settings → Membership card (Figma pages 20
// and 33): Plan, Member since, Renews on / Access until, Payment method, plus
// the legacy (Pro/Max) and payment-problem flags. PURE: turns a Stripe
// subscription (or none) into display strings. Covered by
// test/membership-summary.test.js. Nothing is invented: a value Stripe
// doesn't give us is null and the card leaves that row out.

const { isEnding, periodEnd, intervalOf, pendingSwitchFrom, switchTarget } = require('./subscription-state');

const CARD_BRANDS = {
  visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover',
  diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay', eftpos_au: 'eftpos',
};

/** Unix seconds → "14 November 2027" in Sydney time, or null. */
function auDate(unixSeconds) {
  const n = Number(unixSeconds);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Sydney' });
}

const PLAN_NAMES = { member: 'HelloMaal Membership', pro: 'HelloMaal Pro', max: 'HelloMaal Max' };
const INTERVALS = { year: 'Annual', month: 'Monthly' };

/** "HelloMaal Membership · Annual" (interval from the Stripe price; Annual when Stripe doesn't say). */
function planLabel(plan, sub = null) {
  const p = String(plan || '').toLowerCase();
  const name = PLAN_NAMES[p];
  if (!name) return null;
  const interval = pendingSwitchFrom(sub) || intervalOf(sub);
  const label = INTERVALS[interval] || (p === 'member' ? 'Annual' : null);
  return label ? `${name} · ${label}` : name;
}

/** The subscription's price, e.g. { price: '$14.99', interval: 'month' }, or nulls (AUD only). */
function priceLabel(sub) {
  const item = sub && sub.items && sub.items.data && sub.items.data[0];
  const p = item && item.price;
  const cents = p && Number(p.unit_amount);
  const interval = (p && p.recurring && p.recurring.interval) || null;
  if (!p || !Number.isInteger(cents) || cents <= 0 || String(p.currency || '').toLowerCase() !== 'aud') return { price: null, interval };
  return { price: '$' + (cents / 100).toFixed(2), interval };
}

function paymentMethodLabel(pm) {
  if (!pm || typeof pm !== 'object') return null;
  const card = pm.card;
  if (card && card.last4) return `${CARD_BRANDS[card.brand] || 'Card'} ending ${card.last4}`;
  if (pm.type === 'au_becs_debit' && pm.au_becs_debit && pm.au_becs_debit.last4) return `Bank account ending ${pm.au_becs_debit.last4}`;
  return null;
}

/**
 * plan: users.plan; sub: the live Stripe subscription (expanded
 * default_payment_method) or null; customerPm: the customer's default
 * payment method when the subscription has none; past: an unpaid member's
 * earlier subscriptions, for the day their membership ended.
 *
 * switchTo: the interval they can move to at the next renewal, or null.
 * switchingTo: a switch that is waiting for the renewal, or null (switchTo is
 * then the way back). `price` and `interval` are always what renews next.
 */
function membershipSummary({ plan, sub = null, customerPm = null, hasCustomer = false, past = [] } = {}) {
  const p = String(plan || '').toLowerCase();
  const label = planLabel(p, sub);
  if (!label) {
    const ended = Math.max(0, ...past.filter((x) => x && x.status === 'canceled').map((x) => Number(x.ended_at) || 0));
    return { paid: false, plan: null, legacy: false, memberSince: null, renewsOn: null, endsOn: null, price: null, interval: null, paymentMethod: null, pastDue: false, hasBilling: !!hasCustomer, endedOn: auDate(ended), switchTo: null, switchingTo: null };
  }
  const s = sub && typeof sub === 'object' ? sub : null;
  const renews = periodEnd(s);
  const cancelling = isEnding(s);
  return {
    paid: true,
    plan: label,
    legacy: p === 'pro' || p === 'max',
    memberSince: s ? auDate(s.start_date || s.created) : null,
    renewsOn: s && !cancelling ? auDate(renews) : null,
    endsOn: s && cancelling ? auDate(s.cancel_at || renews) : null,
    ...priceLabel(s),
    paymentMethod: paymentMethodLabel(s && s.default_payment_method && typeof s.default_payment_method === 'object' ? s.default_payment_method : customerPm),
    pastDue: !!(s && (s.status === 'past_due' || s.status === 'unpaid')),
    hasBilling: !!hasCustomer,
    endedOn: null,
    switchTo: switchTarget(p, s),
    switchingTo: pendingSwitchFrom(s) ? intervalOf(s) : null,
  };
}

/**
 * The same card for a membership bought in the iPhone app (a row from
 * db/app-store.js). Apple never tells us which card they use. Until Apple says
 * whether it renews, it is shown as renewing, which is how every one starts.
 */
function appStoreSummary(row) {
  const { intervalOf: appleInterval, accessUntil } = require('./app-store');
  const seconds = (d) => (d ? new Date(d).getTime() / 1000 : null);
  const ending = row.autoRenews === false;
  const interval = appleInterval(row.productId);
  // In Apple's grace period: the renewal didn't go through and Apple is trying
  // again, so the renewal day has passed and there is no new one to show yet.
  const pastDue = !!(row.graceUntil && row.graceUntil > row.expiresAt);
  return {
    paid: true,
    plan: `${PLAN_NAMES.member} · ${INTERVALS[interval]}`,
    legacy: false,
    memberSince: auDate(seconds(row.startedAt)),
    renewsOn: ending || pastDue ? null : auDate(seconds(row.expiresAt)),
    endsOn: ending ? auDate(seconds(accessUntil(row))) : null,
    price: row.currency === 'aud' && row.priceCents > 0 ? '$' + (row.priceCents / 100).toFixed(2) : null,
    interval,
    paymentMethod: 'Apple',
    pastDue,
    hasBilling: false,
    endedOn: null,
    switchTo: null,
    switchingTo: null,
  };
}

module.exports = { membershipSummary, appStoreSummary, auDate, planLabel, priceLabel, paymentMethodLabel };
