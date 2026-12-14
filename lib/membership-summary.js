'use strict';
// lib/membership-summary.js — the Settings → Membership card (Figma page 20):
// Plan, Member since, Renews on, Payment method. PURE: turns a Stripe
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

function planLabel(plan) {
  const p = String(plan || '').toLowerCase();
  if (p === 'pro') return 'Pro (legacy plan)';
  if (p === 'max') return 'Max (legacy plan)';
  if (p === 'member') return 'HelloMaal Membership · Annual';
  return null;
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
function membershipSummary({ plan, sub = null, customerPm = null } = {}) {
  const label = planLabel(plan);
  if (!label) return { paid: false, plan: null, memberSince: null, renewsOn: null, endsOn: null, paymentMethod: null };
  const s = sub && typeof sub === 'object' ? sub : null;
  // Newer Stripe API versions keep the period end on the subscription item.
  const periodEnd = s ? (s.current_period_end || (s.items && s.items.data && s.items.data[0] && s.items.data[0].current_period_end)) : null;
  const cancelling = !!(s && s.cancel_at_period_end);
  return {
    paid: true,
    plan: label,
    memberSince: s ? auDate(s.start_date || s.created) : null,
    renewsOn: s && !cancelling ? auDate(periodEnd) : null,
    endsOn: s && cancelling ? auDate(s.cancel_at || periodEnd) : null,
    paymentMethod: paymentMethodLabel(s && s.default_payment_method && typeof s.default_payment_method === 'object' ? s.default_payment_method : customerPm),
  };
}

module.exports = { membershipSummary, auDate, planLabel, paymentMethodLabel };
