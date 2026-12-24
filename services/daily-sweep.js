// services/daily-sweep.js — the daily jobs behind GET /internal/digest/run:
// net-worth snapshots, the daily summary email, then the zakat, renewal and
// will reminders. The route saves one job a day in background_jobs and answers
// straight away; this runs it in the web process, because the import worker is
// not switched on in production.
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
  ['zakat', () => require('./zakat-api').sendDueReminders()],
  ['renewals', () => require('./renewal-reminders').sendDueRenewalReminders()],
  ['will-reviews', () => require('./estate-reminders').sendDueReviews()],
];

/**
 * Run every step once. A failed step never stops the next, but the job is tried
 * again if one threw or a summary email failed. Every email a step sends carries
 * a provider key or a claim of its own, so repeating a step repeats no email.
 */
async function runSteps(job, { steps = STEPS, shouldStop = () => false } = {}) {
  if (Date.now() - new Date(job.created_at).getTime() > TOO_OLD_MS) {
    console.error('[daily-sweep] gave up on a sweep more than 12 hours old');
    monitoring.captureException(new Error('Daily sweep abandoned: more than 12 hours old'));
    return { abandoned: true };
  }
  const results = {};
  let retry = false;
  for (const [name, step] of steps) {
    if (shouldStop()) break;
    try {
      results[name] = await step({ today: job.payload.day, shouldStop });
      const { sent, alreadySent, failed } = results[name] || {};
      if (name === 'digest' && failed) {
        // Out of tries: a few bad addresses end the day, nobody reached is a failure.
        if (job.attempts < job.max_attempts || !(sent + alreadySent)) retry = true;
        if (job.attempts >= job.max_attempts) monitoring.captureException(new Error(`Daily summary not sent to ${failed} member(s)`), { tags: { sweep_step: name } });
      }
    } catch (e) {
      retry = true;
      results[name] = { error: true };
      console.error(`[daily-sweep] ${name} failed:`, safeError(e));
      monitoring.captureException(e, { tags: { sweep_step: name } });
    }
  }
  if (shouldStop()) {
    console.log('[daily-sweep] interrupted:', JSON.stringify(results));
    throw new Error('Daily sweep interrupted');
  }
  console.log(`[daily-sweep] ${retry ? 'will try again' : 'finished'}:`, JSON.stringify(results));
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
    let wait = null;
    try {
      do {
        lookAgain = false;
        while (!stopping && (await worker.runOnce()).status !== 'idle');
        // A job waiting out a retry, or still leased to a server that may have
        // died, has to be looked for again when that wait ends.
        if (!stopping) wait = await jobs.msUntilNextJob([QUEUE]);
      } while (lookAgain && !stopping);
    } catch (e) {
      console.error('[daily-sweep] could not run:', safeError(e));
      monitoring.captureException(e, { tags: { sweep_step: 'job' } });
      wait = retryMs;
    }
    if (wait !== null && !stopping) nextLook = timer(Math.max(1000, wait));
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
