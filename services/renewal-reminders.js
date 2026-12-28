'use strict';
// services/renewal-reminders.js — daily sweep for "Remind me 30 days before my
// membership renews" (Settings › Membership › cancel flow, Figma page 33).
// Runs from GET /internal/digest/run. For each member who asked, reads their
// live Stripe subscription and emails once, 30 days before it renews
// (lib/renewal-reminder.js decides). Best-effort per member.

const { safeError } = require('../lib/safe-log');
const { shouldRemind } = require('../lib/renewal-reminder');

async function sendDueRenewalReminders({ nowMs = Date.now() } = {}) {
  if (!process.env.STRIPE_SECRET_KEY) return { sent: 0, skipped: 'no_stripe' };
  const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
  const { listLiveSubscriptions } = require('./stripe-subscriptions');
  const { usersWithRenewalReminder, markRenewalReminderSent } = require('../db/users');
  const { renewalReminderEmail } = require('./auth-emails');
  const { auDate } = require('../lib/membership-summary');
  const { formatAud } = require('../lib/membership');
  const { sendEmail } = require('./email');

  const users = await usersWithRenewalReminder();
  let sent = 0;
  let failed = 0;
  for (const u of users) {
    try {
      const live = await listLiveSubscriptions(stripe, u.stripe_customer_id);
      const sub = live.find((s) => ['active', 'trialing'].includes(s.status)) || null;
      const decision = shouldRemind({ savedPrefs: u.notification_prefs, sub, nowMs });
      if (!decision.send) continue;
      // The member's own price (old $49.99/yr members keep theirs).
      const price = decision.amountCents != null ? formatAud(decision.amountCents) : null;
      await sendEmail({ to: u.email, ...renewalReminderEmail({ renewsOn: auDate(decision.periodEnd), price }),
        idempotencyKey: `renewal-reminder-${u.id}-${decision.periodEnd}` });
      await markRenewalReminderSent(u.id, decision.periodEnd);
      sent++;
    } catch (e) {
      failed++;
      console.error('[renewal-reminder] member failed:', safeError(e));
    }
  }
  return { sent, failed };
}

module.exports = { sendDueRenewalReminders };
