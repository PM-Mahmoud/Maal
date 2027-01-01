'use strict';
// lib/membership.js — the single paid plan + the 14-day free trial.
// Spec: specs/onboarding-v2-membership.md (decided 2026-11-15).
//
// One plan for sale: HelloMaal Membership, billed monthly at $14.99 or yearly
// at $149.90 (AUD, GST included; yearly = 2 months free). Pricing set by
// Mahmoud on 15 Dec 2026, replacing the $4.99-first-year / $49.99-a-year
// offer; anyone already paying that keeps their subscription. The old Pro
// ($20/mo) and Max ($200/mo) plans are no longer sold either; anyone already
// on them keeps their plan ("grandfathered").
//
// Everyone gets a 14-day trial with full member access and no card. After it
// ends, an account without a paid plan is "free": the dashboard shows the
// paywall and AI features return an upgrade prompt.
//
// PURE — no DB, no Stripe. Amounts are integer CENTS. Covered by
// test/membership.test.js.

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 14;

const MEMBERSHIP = Object.freeze({
  key: 'member',
  name: 'HelloMaal Membership',
  currency: 'aud',
  intervals: Object.freeze(['month', 'year']),
  defaultInterval: 'year',
  monthCents: 1499,       // $14.99 a month
  yearCents: 14990,       // $149.90 a year (billed annually)
});

// Price for a billing interval, in cents ('month' | 'year'); anything else
// falls back to the default (yearly).
function priceCents(interval) {
  return interval === 'month' ? MEMBERSHIP.monthCents : MEMBERSHIP.yearCents;
}

function normaliseInterval(interval) {
  const v = String(interval || '').toLowerCase();
  return MEMBERSHIP.intervals.includes(v) ? v : MEMBERSHIP.defaultInterval;
}

// What paying yearly saves over 12 monthly payments: $29.98, exactly two
// months ($14.99 × 2), so the "2 months free" label is true.
const YEARLY_SAVING_CENTS = 12 * MEMBERSHIP.monthCents - MEMBERSHIP.yearCents; // 2998
const YEARLY_FREE_MONTHS = Math.floor(YEARLY_SAVING_CENTS / MEMBERSHIP.monthCents); // 2

// Yearly price members who joined before 15 Dec 2026 still pay. Only used to
// recognise those older Stripe subscriptions (no plan metadata) as `member`.
const LEGACY_MEMBER_YEAR_CENTS = Object.freeze([4999]);

// Plans that grant full access on their own. pro/max are legacy (not sold).
const PAID_PLANS = Object.freeze(['member', 'pro', 'max']);

function isPaidPlan(plan) {
  return PAID_PLANS.includes(String(plan || '').toLowerCase());
}

function trialEndsAt(startedAt) {
  const start = new Date(startedAt);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + TRIAL_DAYS * DAY_MS);
}

// trial = { started_at, ends_at } row (or null). Returns where it stands now.
// daysLeft rounds UP, so a trial with 3 hours left shows "1 day left".
function trialStatus(trial, now) {
  if (!trial) return { active: false, endsAt: null, daysLeft: 0 };
  const ends = trial.ends_at ? new Date(trial.ends_at) : trialEndsAt(trial.started_at);
  if (!ends || Number.isNaN(ends.getTime())) return { active: false, endsAt: null, daysLeft: 0 };
  const t = now ? new Date(now).getTime() : Date.now();
  const msLeft = ends.getTime() - t;
  return {
    active: msLeft > 0,
    endsAt: ends,
    daysLeft: msLeft > 0 ? Math.ceil(msLeft / DAY_MS) : 0,
  };
}

// The plan whose limits apply right now:
//   paid plan        → that plan (member / legacy pro / legacy max)
//   trial still live → 'member' (full access during the trial)
//   otherwise        → 'free' (paywall)
function effectivePlan(basePlan, trial, now) {
  const base = String(basePlan || '').toLowerCase();
  if (isPaidPlan(base)) return base;
  return trialStatus(trial, now).active ? MEMBERSHIP.key : 'free';
}

// Everything the app needs to know about a user's access, in one shape.
function accessFor(basePlan, trial, now) {
  const status = trialStatus(trial, now);
  const plan = effectivePlan(basePlan, trial, now);
  const paid = isPaidPlan(basePlan);
  return {
    plan,                          // limits key for lib/plan-limits.js
    basePlan: String(basePlan || 'free').toLowerCase(),
    paid,
    trial: paid ? null : { active: status.active, endsAt: status.endsAt, daysLeft: status.daysLeft },
    paywalled: !paid && !status.active,
  };
}

// One membership covers the household: the first person pays and everyone they
// invited gets that access (Mahmoud, 2 Jan 2027). `payers` are the people who
// pay for the households this member was invited into, as { id, email, plan }.
// Returns the member's access, or null when nobody pays. A payer's free trial
// covers nobody else, or a new email address every 14 days would be free access
// for good. `paid` is false because this member has no plan of their own, and
// can still buy one. `usageUserId` is the payer: one shared AI allowance.
function familyAccess(payers, exemptEmails) {
  for (const p of payers || []) {
    const plan = isPaidPlan(p.plan) ? p.plan : isEmailListed(p.email, exemptEmails) ? MEMBERSHIP.key : null;
    if (plan) {
      return { ...accessFor(plan, null), basePlan: 'free', paid: false, coveredByFamily: true, usageUserId: p.id };
    }
  }
  return null;
}

// Accounts that never see the paywall (e.g. the founder's own account while
// testing), and, with AI_UNLIMITED_EMAILS, accounts with no monthly Ask
// HelloMaal cap. `list` is a comma/space-separated string of emails, read from the
// env var by services/access.js — never hard-coded here
// (the repo is public). Case-insensitive; blank list exempts nobody.
function isEmailListed(email, list) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return false;
  return String(list || '')
    .split(/[\s,]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean)
    .includes(e);
}

function formatAud(cents) {
  return '$' + (cents / 100).toFixed(2);
}

// The one offer line used everywhere the price appears (both prices, so the
// yearly saving is never shown without the price it saves against).
function offerLine() {
  return `${formatAud(MEMBERSHIP.monthCents)}/month, or ${formatAud(MEMBERSHIP.yearCents)}/year billed annually (${YEARLY_FREE_MONTHS} months free). Cancel anytime.`;
}

module.exports = {
  DAY_MS,
  TRIAL_DAYS,
  MEMBERSHIP,
  priceCents,
  normaliseInterval,
  YEARLY_SAVING_CENTS,
  YEARLY_FREE_MONTHS,
  LEGACY_MEMBER_YEAR_CENTS,
  PAID_PLANS,
  isPaidPlan,
  trialEndsAt,
  trialStatus,
  effectivePlan,
  accessFor,
  familyAccess,
  isEmailListed,
  isPaywallExempt: isEmailListed,
  formatAud,
  offerLine,
  // What the membership includes, in the same words in the app and on /pricing.
  BENEFITS: require('../shared/membership-benefits.json'),
};
