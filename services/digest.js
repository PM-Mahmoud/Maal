// services/digest.js — daily portfolio-summary digest sweep (PR 10).
//
// Iterates users who opted in (notification_prefs.daily_digest = true), builds
// each one's digest model from their real data, and emails it via Resend. Hit by
// an external scheduler once a day (GET /internal/digest/run, cron-secret gated).
// Best-effort per user — one failure never aborts the sweep. Each member is
// claimed for the day before their email goes out, so calling it again the same
// day only reaches members who haven't had one.

const { safeError } = require('../lib/safe-log');
const { usersWithDigestOptIn } = require('../db/users');
const { effectiveProfile } = require('./financial-health');
const { computeMaalScore } = require('../lib/maal-score');
const { snapshotValuesFromProfile, getSnapshots } = require('../db/snapshots');
const { buildDigestModel } = require('../lib/digest');
const { getCashFlowTransactions } = require('../db/transactions');
const { sendPortfolioDigest } = require('./email');
const membership = require('../lib/membership');
const usage = require('../db/usage');
const { sydneyDate } = require('../lib/market-brief');

let _running = false;

// The summary comes with a trial or a membership, like the pages it links to.
// Reads the trial without starting one: no trial yet means it hasn't ended.
function hasAccess(user, now) {
  if (!user.trial_ends_at || membership.isPaywallExempt(user.email, process.env.PAYWALL_EXEMPT_EMAILS)) return true;
  return !membership.accessFor(user.plan, { ends_at: user.trial_ends_at }, now).paywalled;
}

async function digestModelFor(userId) {
  const { effective: profile } = await effectiveProfile(userId);
  const snap = snapshotValuesFromProfile(profile);
  const maal = computeMaalScore(profile);
  const [snapshots, transactions] = await Promise.all([
    getSnapshots(userId, 30).catch(() => []),
    getCashFlowTransactions(userId, 30).catch(() => []),
  ]);
  return buildDigestModel({ snap, maal, snapshots, profile, transactions });
}

async function runDailyDigest({
  listUsers = usersWithDigestOptIn, modelFor = digestModelFor, send = sendPortfolioDigest,
  db = usage, today = sydneyDate(),
} = {}) {
  if (_running) return { sent: 0, skipped: true };
  _running = true;
  try {
    const users = (await listUsers()).filter((u) => hasAccess(u));
    let sent = 0;
    let failed = 0;
    let alreadySent = 0;
    for (const u of users) {
      let claimed = false;
      try {
        // Built before the claim: a restart between claim and send loses that
        // member's email for the day, so keep the gap to the send itself.
        const model = await modelFor(u.id);
        claimed = await db.claimDigest(u.id, today);
        if (!claimed) { alreadySent++; continue; }
        // The key covers a send that timed out here but reached the provider:
        // the claim is released, and the provider refuses the second copy.
        await send(u, model, { idempotencyKey: `daily-digest-${u.id}-${today}` });
        sent++;
      } catch (e) {
        failed++;
        console.error('[digest] Delivery failed:', safeError(e));
        if (claimed) await db.releaseDigest(u.id, today).catch((err) => console.error('[digest] Could not release claim:', safeError(err)));
      }
    }
    return { candidates: users.length, sent, failed, alreadySent };
  } finally {
    _running = false;
  }
}

module.exports = { runDailyDigest, hasAccess };
