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
// After a failure, look again this often. db/background-jobs.js failJob waits
// longer each time, up to 32 minutes before the last attempt, so nine looks.
const RETRY_CHECK_MS = 5 * 60 * 1000;
const RETRY_LOOKS = 9;

const STEPS = [
  ['snapshots', () => require('./daily-snapshots').captureDailySnapshots()],
  ['digest', (options) => require('./digest').runDailyDigest(options)],
  ['zakat', () => require('./zakat-api').sendDueReminders()],
  ['renewals', () => require('./renewal-reminders').sendDueRenewalReminders()],
  ['will-reviews', () => require('./estate-reminders').sendDueReviews()],
];

/**
 * Run every step once. A failed step never stops the next, but the job is tried
 * again if one threw, or if a summary email failed and attempts are left.
 */
async function runSteps(job, { steps = STEPS, shouldStop = () => false } = {}) {
  const results = {};
  let retry = false;
  for (const [name, step] of steps) {
    if (shouldStop()) break;
    try {
      results[name] = await step({ today: job.payload.day, shouldStop });
      if (name === 'digest' && results[name]?.failed && job.attempts < job.max_attempts) retry = true;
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
  let stopping = false;
  let looksLeft = 0;
  let timers = [];

  const worker = createBackgroundWorker({
    jobs,
    queues: [QUEUE],
    leaseSeconds,
    workerId: `web:${os.hostname()}:${process.pid}:${crypto.randomUUID()}`,
    handlers: {
      [JOB_TYPE]: (job, { signal }) => runSteps(job, { steps, shouldStop: () => stopping || signal.aborted }),
    },
  });

  function later(ms) {
    if (stopping) return;
    const timer = setTimeout(() => { timers = timers.filter((t) => t !== timer); drain(); }, ms);
    timer.unref?.();
    timers.push(timer);
  }

  async function runDue() {
    try {
      while (!stopping) {
        const { status } = await worker.runOnce();
        if (status === 'idle') {
          if (looksLeft > 0) { looksLeft--; later(retryMs); }
          return;
        }
        looksLeft = status === 'succeeded' || status === 'dead' ? 0 : RETRY_LOOKS;
      }
    } catch (e) {
      console.error('[daily-sweep] could not run:', safeError(e));
      monitoring.captureException(e, { tags: { sweep_step: 'job' } });
      later(retryMs);
    }
  }

  /** Run whatever is due. One at a time in this process; never rejects. */
  function drain() {
    if (!draining) draining = runDue().finally(() => { draining = null; });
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
    const started = job.status === 'queued';
    drain();
    return { started };
  }

  /** Look for an interrupted job after start-up (production only). */
  function start({ env = process.env } = {}) {
    if (env.NODE_ENV !== 'production' && env.DAILY_SWEEP !== 'on') return false;
    START_CHECKS_MS.forEach(later);
    return true;
  }

  /** Finish the email in hand, hand the job back, and resolve. */
  async function stop() {
    stopping = true;
    timers.forEach(clearTimeout);
    timers = [];
    await draining;
  }

  return { request, drain, start, stop };
}

module.exports = { createDailySweep, runSteps, dailySweep: createDailySweep() };
