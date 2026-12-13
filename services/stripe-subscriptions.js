'use strict';
// services/stripe-subscriptions.js — list every subscription for a Stripe
// customer that is still live (billing or able to bill). Paginates, so a
// customer with more than one page of subscriptions is never partly missed.
// Used by downgrade (routes/billing.js) and account deletion.

// Statuses that can still charge the customer. 'canceled' and
// 'incomplete_expired' are over; everything else must be cancelled.
const CANCELLABLE = new Set(['active', 'trialing', 'past_due', 'unpaid', 'incomplete']);
const MAX_PAGES = 20; // 20 x 100 = 2,000 subscriptions; a hard stop against a runaway loop

async function listLiveSubscriptions(stripe, customer) {
  const live = [];
  let startingAfter;
  for (let page = 0; page < MAX_PAGES; page++) {
    const args = { customer, status: 'all', limit: 100 };
    if (startingAfter) args.starting_after = startingAfter;
    const res = await stripe.subscriptions.list(args);
    const data = (res && res.data) || [];
    for (const sub of data) if (CANCELLABLE.has(sub.status)) live.push(sub);
    if (!res || !res.has_more || !data.length) return live;
    startingAfter = data[data.length - 1].id;
  }
  throw new Error('Too many Stripe subscriptions to list safely');
}

module.exports = { listLiveSubscriptions, CANCELLABLE };
