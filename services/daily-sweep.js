// services/daily-sweep.js — the daily jobs behind GET /internal/digest/run:
// net-worth snapshots, the daily summary email, then the zakat, renewal, bank
// permission and will reminders. The route saves one job a day in background_jobs and answers
// straight away; this runs it in the web process, because production has
// no separate worker (services/import-runner.js runs only bank imports).
//
// The saved job is what survives a deploy or a crash. A stopping server hands
// it back; a crashed one leaves a lease that runs out after a minute. Either
// way the next server picks it up a few minutes after it starts, and members
// already emailed are skipped (db/usage.js claimDigest).
const crypto = require('crypto');
const os = require('os');
const { safeError } = require('../lib/safe-log');
const monitoring = require('../lib/monitoring');
const { sydneyDate } = require('../lib/market-brief');
const { createBackgroundWorker } = require('./background-worker');

const QUEUE = 'daily-sweep';
const JOB_TYPE = 'daily_sweep';
// Being interrupted uses up an attempt too, so leave room for a busy day.
const MAX_ATTEMPTS = 8;
// After start-up: past the old server's shutdown and its one-minute lease. The
// second look covers a slow handover.
const START_CHECKS_MS = [2 * 60 * 1000, 10 * 60 * 1000];
// When the database can't be asked what is due next.
const RETRY_CHECK_MS = 5 * 60 * 1000;
// Yesterday's figures are not worth an email next to today's.
const TOO_OLD_MS = 12 * 60 * 60 * 1000;

const STEPS = [
  ['snapshots', () => require('./daily-snapshots').captureDailySnapshots()],
  ['digest', (options) => require('./digest').runDailyDigest(options)],
  ['zakat', (options) => require('./zakat-api').sendDueReminders(options)],
  ['renewals', () => require('./renewal-reminders').sendDueRenewalReminders()],
  ['app-store', () => require('./app-store').appStore().clearLapsed()],
  ['bank-renewals', () => require('./bank-consent-reminders').sendDueBankReminders()],
  ['will-reviews', (options) => require('./estate-reminders').sendDueReviews(options)],
];

/**
 * Run every step once. A failed step never stops the next, but the job is tried
 * again if one threw or couldn't reach somebody. Every email carries a provider
 * key, so repeating a step repeats no email. On the last try, a few members who
 * still fail end the day; summaries that reached nobody make the job dead.
 */
async function runSteps(job, { steps = STEPS, shouldStop = () => false } = {}) {
  const lastTry = job.attempts >= job.max_attempts;
  const report = (error, step) => monitoring.captureException(error, { tags: { sweep_step: step } });
  if (Date.now() - new Date(job.created_at).getTime() > TOO_OLD_MS) {
    const error = new Error('Daily sweep is more than 12 hours old, not run');
    if (lastTry) report(error, 'job');
    throw error;
  }
  const results = {};
  let retry = false;
  for (const [name, step] of steps) {
    if (shouldStop()) break;
    try {
      const result = (results[name] = await step({ today: job.payload.day, shouldStop })) || {};
      if (!result.failed) continue;
      if (lastTry) report(new Error(`Daily sweep: ${name} still failing for ${result.failed} member(s)`), name);
      const reachedNobody = name === 'digest' && !(result.sent + result.alreadySent);
      if (!lastTry || reachedNobody) retry = true;
    } catch (e) {
      retry = true;
      results[name] = { error: true };
      console.error(`[daily-sweep] ${name} failed:`, safeError(e));
      report(e, name);
    }
  }
  if (shouldStop()) {
    console.log('[daily-sweep] interrupted:', JSON.stringify(results));
    const error = new Error('Daily sweep interrupted');
    if (lastTry) report(error, 'job');
    throw error;
  }
  console.log(`[daily-sweep] ${!retry ? 'finished' : lastTry ? 'gave up' : 'will try again'}:`, JSON.stringify(results));
  if (retry) throw new Error('Daily sweep step failed');
  return results;
}

function createDailySweep({ jobs = require('../db/background-jobs'), steps = STEPS, leaseSeconds = 60, retryMs = RETRY_CHECK_MS } = {}) {
  let draining = null;
  let lookAgain = false;
  let stopping = false;
  let startChecks = [];
  let nextLook = null;

  const worker = createBackgroundWorker({
    jobs,
    queues: [QUEUE],
    leaseSeconds,
    workerId: `web:${os.hostname()}:${process.pid}:${crypto.randomUUID()}`,
    handlers: {
      [JOB_TYPE]: (job, { signal }) => runSteps(job, { steps, shouldStop: () => stopping || signal.aborted }),
    },
  });

  const timer = (ms) => {
    const t = setTimeout(drain, ms);
    t.unref?.();
    return t;
  };

  async function runDue() {
    clearTimeout(nextLook);
    let due = null;
    try {
      do {
        lookAgain = false;
        while (!stopping && (await worker.runOnce()).status !== 'idle');
        // A job waiting out a retry, or still leased to a server that may have
        // died, has to be looked for again when that wait ends.
        if (!stopping) due = await jobs.nextDueAt([QUEUE]);
      } while (lookAgain && !stopping);
    } catch (e) {
      console.error('[daily-sweep] could not run:', safeError(e));
      monitoring.captureException(e, { tags: { sweep_step: 'job' } });
      due = Date.now() + retryMs;
    }
    if (due && !stopping) nextLook = timer(Math.max(1000, new Date(due).getTime() - Date.now()));
  }

  /** Run whatever is due. One at a time in this process; never rejects. */
  function drain() {
    // A job saved after the current look went past it still gets one.
    if (draining) lookAgain = true;
    else draining = runDue().finally(() => { draining = null; });
    return draining;
  }

  /**
   * Save today's job and start it. Rejects if it can't be saved, so the
   * scheduler sees the failure. A call once today's has ended starts another,
   * which only reaches members who haven't had their email.
   */
  async function request(day = sydneyDate()) {
    let key = day;
    let job;
    do {
      job = await jobs.enqueueJob({ queue: QUEUE, jobType: JOB_TYPE, idempotencyKey: key, payload: { day }, maxAttempts: MAX_ATTEMPTS });
      key = `${day}:after-${job.id}`;
    } while (['succeeded', 'dead', 'cancelled'].includes(job.status));
    const started = job.status === 'queued' && job.attempts === 0;
    drain();
    return { started };
  }

  /** Look for an interrupted job after start-up (production only). */
  function start({ env = process.env } = {}) {
    if (env.NODE_ENV !== 'production' && env.DAILY_SWEEP !== 'on') return false;
    startChecks = START_CHECKS_MS.map(timer);
    return true;
  }

  /** Finish the email in hand, hand the job back, and resolve. */
  async function stop() {
    stopping = true;
    [...startChecks, nextLook].forEach((t) => clearTimeout(t));
    await draining;
  }

  return { request, drain, start, stop };
}

module.exports = { createDailySweep, runSteps, dailySweep: createDailySweep() };
