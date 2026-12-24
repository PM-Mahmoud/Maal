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

// The provider has already accepted this key: the email went out, but the answer
// never reached us, and the figures have changed since.
const alreadyDelivered = (e) => e.status === 409 && e.providerError === 'invalid_idempotent_request';

async function runDailyDigest({
  listUsers = usersWithDigestOptIn, modelFor = digestModelFor, send = sendPortfolioDigest,
  db = usage, today = sydneyDate(), shouldStop = () => false,
} = {}) {
  const users = (await listUsers()).filter((u) => hasAccess(u));
  const result = { candidates: users.length, sent: 0, failed: 0, alreadySent: 0 };
  const logFailure = (what) => (e) => console.error(`[digest] ${what}:`, safeError(e));
  for (const u of users) {
    if (shouldStop()) break;
    let claimed = false;
    try {
      const model = await modelFor(u.id);
      claimed = await db.claimDigest(u.id, today);
      if (!claimed) { result.alreadySent++; continue; }
      // The key covers a send that reached the provider without us knowing: a
      // timeout, or a server that died before it could mark the member as sent.
      await send(u, model, { idempotencyKey: `daily-digest-${u.id}-${today}` });
      result.sent++;
    } catch (e) {
      if (!alreadyDelivered(e)) {
        result.failed++;
        logFailure('Delivery failed')(e);
        if (claimed) await db.releaseDigest(u.id, today).catch(logFailure('Could not release claim'));
        continue;
      }
      result.alreadySent++;
    }
    await db.markDigestSent(u.id, today).catch(logFailure('Could not mark as sent'));
  }
  return result;
}

module.exports = { runDailyDigest, hasAccess };
