'use strict';
// lib/membership-summary.js — the Settings → Membership card (Figma pages 20
// and 33): Plan, Member since, Renews on / Access until, Payment method, plus
// the legacy (Pro/Max) and payment-problem flags. PURE: turns a Stripe
// subscription (or none) into display strings. Covered by
// test/membership-summary.test.js. Nothing is invented: a value Stripe
// doesn't give us is null and the card leaves that row out.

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

/** "HelloMaal Membership · Annual" (interval from the Stripe price; members are annual). */
function planLabel(plan, sub = null) {
  const p = String(plan || '').toLowerCase();
  const name = PLAN_NAMES[p];
  if (!name) return null;
  const item = sub && sub.items && sub.items.data && sub.items.data[0];
  const interval = item && item.price && item.price.recurring && item.price.recurring.interval;
  const label = INTERVALS[interval] || (p === 'member' ? 'Annual' : null);
  return label ? `${name} · ${label}` : name;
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
 * payment method when the subscription has none.
 */
function membershipSummary({ plan, sub = null, customerPm = null, hasCustomer = false } = {}) {
  const p = String(plan || '').toLowerCase();
  const label = planLabel(p, sub);
  if (!label) {
    return { paid: false, plan: null, legacy: false, memberSince: null, renewsOn: null, endsOn: null, paymentMethod: null, pastDue: false, hasBilling: !!hasCustomer };
  }
  const s = sub && typeof sub === 'object' ? sub : null;
  // Newer Stripe API versions keep the period end on the subscription item.
  const periodEnd = s ? (s.current_period_end || (s.items && s.items.data && s.items.data[0] && s.items.data[0].current_period_end)) : null;
  const cancelling = !!(s && s.cancel_at_period_end);
  return {
    paid: true,
    plan: label,
    legacy: p === 'pro' || p === 'max',
    memberSince: s ? auDate(s.start_date || s.created) : null,
    renewsOn: s && !cancelling ? auDate(periodEnd) : null,
    endsOn: s && cancelling ? auDate(s.cancel_at || periodEnd) : null,
    paymentMethod: paymentMethodLabel(s && s.default_payment_method && typeof s.default_payment_method === 'object' ? s.default_payment_method : customerPm),
    pastDue: !!(s && (s.status === 'past_due' || s.status === 'unpaid')),
    hasBilling: !!hasCustomer,
  };
}

module.exports = { membershipSummary, auDate, planLabel, paymentMethodLabel };
