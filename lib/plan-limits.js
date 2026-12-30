'use strict';
const { offerLine } = require('./membership');
// lib/plan-limits.js
// Per-feature usage limits by plan (specs/silvia-parity-tier1-2.md, decision 10).
// COUNT-based (not tokens), reset on the 1st of each month.
//
// Free tier = 0 AI usage BY DESIGN (launch cost guardrail) — free users see
// every UI but AI actions return an upgrade prompt, never an error. Raising
// free allowances later is a one-line change in PLAN_LIMITS.
//
// Testing override: FREE_ADVISOR_MESSAGES (env, default 0) gives Free users a
// monthly Ask Maal allowance without a code change, so the chat can be opened
// to testers and closed again just by editing the env var. It only affects
// advisor_messages (web chat + SMS share it); Research, Radar and AI files stay
// Pro-only. Read at call time, capped at FREE_ADVISOR_MESSAGES_MAX.
//
// `active_radars` is a CONCURRENT limit (how many can be active at once),
// not a monthly counter — it is checked against a live count, not
// usage_counters.

// `member` is the only plan for sale (lib/membership.js: $14.99/month or
// $149.90/year) and also applies during the 14-day trial. Its 100 Ask Maal
// messages/month is a HARD stop that is deliberately never advertised: copy
// says "access to AI chat", and the limit message never states the number.
// `pro`/`max` are legacy — no longer sold, kept for anyone already on them.
const PLAN_LIMITS = {
  free:   { advisor_messages: 0,    research_runs: 0,  active_radars: 0,  ai_files: 0 },
  member: { advisor_messages: 100,  research_runs: 10, active_radars: 10, ai_files: 10 },
  pro:    { advisor_messages: 500,  research_runs: 10, active_radars: 10, ai_files: 10 },
  max:  { advisor_messages: 1000, research_runs: 50, active_radars: 50, ai_files: 100 }, // 1000 = Max soft cap
};

// Answers a month in which Haiku may ask Sonnet for advice, for every account
// that has HelloMaal AI (Mahmoud, 30 Dec 2026). Each costs about US$0.10. After
// that Haiku answers alone, so this is never a refusal and never shown.
const SECOND_LOOKS_PER_MONTH = 10;

const MONTHLY_FEATURES = ['advisor_messages', 'research_runs', 'ai_files'];
const CONCURRENT_FEATURES = ['active_radars'];

function normalizePlan(plan) {
  const p = String(plan || '').toLowerCase();
  return PLAN_LIMITS[p] ? p : 'free';
}

// 'YYYY-MM' period key. Usage resets on the 1st of each month because a new
// month simply has no counter row yet — there is no reset job.
//
// Pinned to Australia/Sydney, not the host's local time: Maal is an Australian
// product, so quotas must roll over at Australian midnight rather than at
// whatever timezone the server happens to run in (Render is UTC, which would
// reset an AU user's quota mid-morning on the 1st, or late on the last day of
// the previous month during daylight saving).
const BILLING_TZ = 'Australia/Sydney';

function periodKey(date) {
  const d = date ? new Date(date) : new Date();
  // en-CA gives YYYY-MM-DD, so slicing to 7 chars yields the YYYY-MM key.
  return d.toLocaleDateString('en-CA', { timeZone: BILLING_TZ }).slice(0, 7);
}

const FREE_ADVISOR_MESSAGES_MAX = 1000;

// Trial allowance (Mahmoud, 17 Dec 2026): a 14-day trial needs no card, so a
// throwaway inbox would otherwise get the full member chat allowance. Trials
// get TRIAL_ADVISOR_MESSAGES (env, default 25) Ask HelloMaal messages a month;
// every other trial limit matches membership. Like the member cap, the number
// is never shown to users.
const TRIAL_ADVISOR_MESSAGES_DEFAULT = 25;
function trialAdvisorMessages() {
  const raw = process.env.TRIAL_ADVISOR_MESSAGES;
  if (raw === undefined || String(raw).trim() === '') return TRIAL_ADVISOR_MESSAGES_DEFAULT;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return TRIAL_ADVISOR_MESSAGES_DEFAULT;
  return Math.min(n, PLAN_LIMITS.member.advisor_messages);
}

// Access from services/access.js (lib/membership.js accessFor): an unpaid
// account on an active trial.
function isTrialAccess(acc) {
  return !!(acc && !acc.paid && acc.trial && acc.trial.active && normalizePlan(acc.plan) !== 'free');
}

// Accounts named in AI_UNLIMITED_EMAILS (services/access.js sets
// `unlimitedAi`) have no monthly Ask HelloMaal cap. This is the PostgreSQL
// INTEGER maximum, not Infinity, because the limit is a query parameter in
// db/usage.js. Use is still counted.
const UNLIMITED_ADVISOR_MESSAGES = 2147483647;

// The limit that applies to this account's access, trial allowance included.
// Gates use this rather than limitFor(acc.plan) so trials get their own cap.
function limitForAccess(acc, feature) {
  if (feature === 'advisor_messages' && acc && acc.unlimitedAi) return UNLIMITED_ADVISOR_MESSAGES;
  const base = limitFor(acc && acc.plan, feature);
  if (feature === 'advisor_messages' && isTrialAccess(acc)) return Math.min(base, trialAdvisorMessages());
  return base;
}

// Free-tier Ask Maal allowance from env. Anything missing, non-numeric or
// negative means 0 (the launch guardrail); fractions round down.
function freeAdvisorMessages() {
  const n = Math.floor(Number(process.env.FREE_ADVISOR_MESSAGES));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, FREE_ADVISOR_MESSAGES_MAX);
}

function limitFor(plan, feature) {
  const p = normalizePlan(plan);
  if (p === 'free' && feature === 'advisor_messages') return freeAdvisorMessages();
  const limits = PLAN_LIMITS[p];
  return Object.prototype.hasOwnProperty.call(limits, feature) ? limits[feature] : 0;
}

// Can this plan use `feature` given `used` so far this period (or currently
// active, for concurrent features)? → { allowed, plan, limit, used, remaining }
// `limitOverride` (from limitForAccess) replaces the plan limit, for trials.
function evaluate(plan, feature, used, limitOverride) {
  const p = normalizePlan(plan);
  const limit = limitOverride != null ? limitOverride : limitFor(p, feature);
  const u = Math.max(0, Number(used) || 0);
  return {
    allowed: u < limit,
    plan: p,
    feature,
    limit,
    used: u,
    remaining: Math.max(0, limit - u),
  };
}

// How full this period's allowance is, as a whole percent 0–100 (Settings ›
// Membership usage bar). A plan with no allowance (0) reads as 100 once used,
// else 0, so the bar never divides by zero.
function usagePercent(plan, feature, used, limitOverride) {
  const limit = limitOverride != null ? limitOverride : limitFor(plan, feature);
  const u = Math.max(0, Number(used) || 0);
  if (!(limit > 0)) return u > 0 ? 100 : 0;
  return Math.min(100, Math.round((u / limit) * 100));
}

// User-facing upgrade copy per feature (shown in place of an error).
// opts.trial: the account is on its free trial (isTrialAccess).
function upgradeMessage(plan, feature, opts) {
  const p = normalizePlan(plan);
  const names = {
    advisor_messages: 'Ask HelloMaal messages',
    research_runs: 'research reports',
    active_radars: 'active radars',
    ai_files: 'AI-generated files',
  };
  const name = names[feature] || 'this feature';
  const join = 'Join HelloMaal in Settings › Membership: ' + offerLine();
  if (p === 'free' && feature === 'advisor_messages' && limitFor(p, feature) > 0) {
    return 'You’ve used your free Ask HelloMaal messages for this month. ' + join;
  }
  if (p === 'free') {
    return 'You need a membership to use ' + name + '. ' + join;
  }
  if (opts && opts.trial && feature === 'advisor_messages') {
    return 'You’ve used the Ask HelloMaal messages included in your free trial. ' + join;
  }
  // Members: never state the number (the chat cap is unadvertised).
  if (p === 'member') {
    if (CONCURRENT_FEATURES.includes(feature)) {
      return 'You’ve reached your active radar limit. Pause or delete a radar to add another.';
    }
    if (feature === 'advisor_messages') {
      return 'You’ve reached this month’s Ask HelloMaal limit. It resets on the 1st.';
    }
    return 'You’ve used this month’s ' + name + '. Your usage resets on the 1st.';
  }
  const planName = p === 'pro' ? 'Pro' : 'Max';
  const upsell = ''; // legacy plans: nothing higher is sold any more
  // active_radars is a concurrent limit, not a monthly quota — don't mention a reset.
  if (CONCURRENT_FEATURES.includes(feature)) {
    return 'You’ve reached the ' + limitFor(p, feature) + '-radar limit on the ' + planName + ' plan. Pause or delete a radar to add another.' + upsell;
  }
  return 'You’ve used all your ' + name + ' for this month on the ' + planName + ' plan. Your usage resets on the 1st.' + upsell;
}

module.exports = { PLAN_LIMITS, SECOND_LOOKS_PER_MONTH, UNLIMITED_ADVISOR_MESSAGES, FREE_ADVISOR_MESSAGES_MAX, TRIAL_ADVISOR_MESSAGES_DEFAULT, trialAdvisorMessages, isTrialAccess, limitForAccess, MONTHLY_FEATURES, CONCURRENT_FEATURES, normalizePlan, periodKey, limitFor, evaluate, usagePercent, upgradeMessage };
