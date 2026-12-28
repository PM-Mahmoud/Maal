'use strict';
// services/access.js — "what can this user do right now?"
//
// Joins the user's stored plan (users.plan) with their 14-day trial
// (user_trials) using the pure rules in lib/membership.js. Every usage gate
// (routes/api.js) and the Plan & Usage endpoint ask here, so
// trial users get member limits and expired trials hit the paywall.

const { safeError } = require('../lib/safe-log');
const membership = require('../lib/membership');
const trialsDb = require('../db/trials');

// user = row from db/users (needs id + plan). A row from findUserWithTrial also
// carries `trial`, which saves the lookup. Never throws: if the trial
// lookup fails we fall back to the stored plan alone (a paid user is
// unaffected; an unpaid user is treated as trialing so an outage never locks
// a new user out of the app they just joined). The failure is logged.
async function forUser(user, now) {
  const acc = await planAccess(user, now);
  // AI_UNLIMITED_EMAILS lifts only the monthly Ask HelloMaal cap
  // (lib/plan-limits.js limitForAccess); the plan and paywall don't change.
  if (user && membership.isEmailListed(user.email, process.env.AI_UNLIMITED_EMAILS)) acc.unlimitedAi = true;
  return acc;
}

async function planAccess(user, now) {
  if (!user) return membership.accessFor('free', null, now);
  if (membership.isPaidPlan(user.plan)) return membership.accessFor(user.plan, null, now);
  // Exempt accounts (PAYWALL_EXEMPT_EMAILS) get member access and no paywall.
  if (membership.isPaywallExempt(user.email, process.env.PAYWALL_EXEMPT_EMAILS)) {
    return membership.accessFor(membership.MEMBERSHIP.key, null, now);
  }
  let trial = user.trial || null;
  try {
    if (!trial) trial = await trialsDb.getOrStartTrial(user.id);
  } catch (e) {
    console.error('[access] trial lookup failed, failing open:', safeError(e));
    return membership.accessFor(user.plan, { ends_at: new Date(Date.now() + membership.DAY_MS) }, now);
  }
  return membership.accessFor(user.plan, trial, now);
}

module.exports = { forUser };
