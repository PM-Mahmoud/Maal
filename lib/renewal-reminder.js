'use strict';
// lib/renewal-reminder.js — "Remind me 30 days before my membership renews"
// (Figma page 33, cancel flow step 1, 489:1053). PURE: decides whether today
// is the day to email the reminder. The daily sweep (services/renewal-
// reminders.js, run from GET /internal/digest/run) supplies the Stripe
// subscription and the member's saved preferences.
// Covered by test/renewal-reminder.test.js.

const { readPrefs } = require('./notification-prefs');
const { isEnding } = require('./subscription-state');

const REMIND_DAYS = 30;
// The sweep runs once a day; a 3-day window covers a missed run without
// sending twice (the sent marker below stops repeats).
const WINDOW_DAYS = 3;
const SENT_KEY = 'renewal_reminder_sent_for';

/** Calendar date (YYYY-MM-DD) in Sydney for a millisecond timestamp. */
function sydneyDay(ms) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
}

/** Whole Sydney calendar days from `nowMs` until the unix-seconds `periodEnd` (negative once passed). */
function daysUntil(periodEnd, nowMs) {
  const end = Number(periodEnd);
  if (!Number.isFinite(end) || end <= 0) return null;
  const a = Date.parse(`${sydneyDay(nowMs)}T00:00:00Z`);
  const b = Date.parse(`${sydneyDay(end * 1000)}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

/** The renewal (period end) of a Stripe subscription, unix seconds, or null. */
function periodEndOf(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const v = sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end);
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The subscription's billing interval ('month' | 'year') and AUD amount in cents, from its price. */
function priceOf(sub) {
  const price = sub && sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].price;
  if (!price) return { interval: null, amountCents: null };
  const interval = (price.recurring && price.recurring.interval) || null;
  const amount = Number(price.unit_amount);
  const aud = String(price.currency || '').toLowerCase() === 'aud';
  return { interval, amountCents: aud && Number.isInteger(amount) && amount > 0 ? amount : null };
}

/**
 * { send, periodEnd, amountCents, reason }. Sends only when the member asked for the
 * reminder, still wants optional email, the subscription will really renew
 * (active, not cancelling) and the renewal is 30 days away (or up to 3 days
 * closer, if a daily run was missed), and this renewal wasn't reminded yet.
 */
function shouldRemind({ savedPrefs, sub, nowMs }) {
  const prefs = readPrefs(savedPrefs);
  if (!prefs.renewal_reminder) return { send: false, reason: 'not_requested' };
  if (!prefs.email_enabled) return { send: false, reason: 'email_off' };
  // 'trialing' is a member whose monthly/yearly switch waits for the renewal.
  if (!sub || !['active', 'trialing'].includes(sub.status)) return { send: false, reason: 'no_active_subscription' };
  if (isEnding(sub)) return { send: false, reason: 'cancelling' };
  // Monthly members renew every month: a "30 days before" reminder would land
  // the day after each payment, so it only applies to yearly memberships.
  const { interval, amountCents } = priceOf(sub);
  if (interval === 'month') return { send: false, reason: 'monthly' };
  const periodEnd = periodEndOf(sub);
  const days = daysUntil(periodEnd, nowMs);
  if (days == null) return { send: false, reason: 'no_period_end' };
  if (days > REMIND_DAYS || days <= REMIND_DAYS - WINDOW_DAYS) return { send: false, reason: 'not_due', days };
  const sentFor = savedPrefs && Number(savedPrefs[SENT_KEY]);
  if (sentFor === periodEnd) return { send: false, reason: 'already_sent' };
  return { send: true, periodEnd, days, amountCents };
}

module.exports = { REMIND_DAYS, WINDOW_DAYS, SENT_KEY, sydneyDay, daysUntil, periodEndOf, priceOf, shouldRemind };
