// services/daily-sweep.js — the daily jobs behind GET /internal/digest/run:
// net-worth snapshots, the daily summary email, then the zakat, renewal, bank
// permission and will reminders. They take longer as members join, so the route answers
// straight away and this runs after it, in the web process: the job queue only
// runs there while a bank feed is on, so a queued job might never be picked up.
//
// Safe to call twice. A call while a sweep is running starts nothing, and a
// later one the same day skips members already emailed (db/usage.js claimDigest).
const { safeError } = require('../lib/safe-log');
const monitoring = require('../lib/monitoring');

const STEPS = [
  ['snapshots', () => require('./daily-snapshots').captureDailySnapshots()],
  ['digest', () => require('./digest').runDailyDigest()],
  ['zakat', () => require('./zakat-api').sendDueReminders()],
  ['renewals', () => require('./renewal-reminders').sendDueRenewalReminders()],
  ['bank-renewals', () => require('./bank-consent-reminders').sendDueBankReminders()],
  ['will-reviews', () => require('./estate-reminders').sendDueReviews()],
];

let running = false;

/**
 * Start the sweep without waiting for it. Returns false when one is already
 * running, otherwise the promise of its results (which never rejects).
 */
function startDailySweep(steps = STEPS) {
  if (running) return false;
  running = true;
  return run(steps).finally(() => { running = false; });
}

// One failed step never stops the next. The caller has already had its answer,
// so a failure is reported here or nowhere.
async function run(steps) {
  const results = {};
  for (const [name, step] of steps) {
    try {
      results[name] = await step();
    } catch (e) {
      results[name] = { error: true };
      console.error(`[daily-sweep] ${name} failed:`, safeError(e));
      monitoring.captureException(e, { tags: { sweep_step: name } });
    }
  }
  console.log('[daily-sweep] finished:', JSON.stringify(results));
  return results;
}

module.exports = { startDailySweep };
