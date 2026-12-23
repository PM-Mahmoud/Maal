// services/digest.js — daily portfolio-summary digest sweep (PR 10).
//
// Iterates users who opted in (notification_prefs.daily_digest = true), builds
// each one's digest model from their real data, and emails it via Resend. Hit by
// an external scheduler once a day (GET /internal/digest/run, cron-secret gated).
// Best-effort per user — one failure never aborts the sweep.

const { safeError } = require('../lib/safe-log');
const { usersWithDigestOptIn } = require('../db/users');
const { effectiveProfile } = require('./financial-health');
const { computeMaalScore } = require('../lib/maal-score');
const { snapshotValuesFromProfile, getSnapshots } = require('../db/snapshots');
const { buildDigestModel } = require('../lib/digest');
const { getCashFlowTransactions } = require('../db/transactions');
const { sendPortfolioDigest } = require('./email');
const membership = require('../lib/membership');

let _running = false;

// The summary comes with a trial or a membership, like the pages it links to.
// Reads the trial without starting one: no trial yet means it hasn't ended.
function hasAccess(user, now) {
  if (!user.trial_ends_at || membership.isPaywallExempt(user.email, process.env.PAYWALL_EXEMPT_EMAILS)) return true;
  return !membership.accessFor(user.plan, { ends_at: user.trial_ends_at }, now).paywalled;
}

async function runDailyDigest() {
  if (_running) return { sent: 0, skipped: true };
  _running = true;
  try {
    const users = (await usersWithDigestOptIn()).filter((u) => hasAccess(u));
    let sent = 0;
    let failed = 0;
    for (const u of users) {
      try {
        const { effective: profile } = await effectiveProfile(u.id);
        const snap = snapshotValuesFromProfile(profile);
        const maal = computeMaalScore(profile);
        const [snapshots, transactions] = await Promise.all([
          getSnapshots(u.id, 30).catch(() => []),
          getCashFlowTransactions(u.id, 30).catch(() => []),
        ]);
        const model = buildDigestModel({ snap, maal, snapshots, profile, transactions });
        await sendPortfolioDigest(u, model);
        sent++;
      } catch (e) {
        failed++;
        console.error('[digest] Delivery failed:', safeError(e));
      }
    }
    return { candidates: users.length, sent, failed };
  } finally {
    _running = false;
  }
}

module.exports = { runDailyDigest, hasAccess };
