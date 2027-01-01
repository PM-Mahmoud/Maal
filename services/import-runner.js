'use strict';

// Runs queued bank imports inside the web server, because production has no
// separate worker. It sleeps until something is due instead of polling every
// second: polling would keep the database awake (and billing) all day. Whoever
// queues an import calls wake(). The separate worker (scripts/background-worker.js)
// can run beside this one: each job is claimed by one of them only.
//
// Does nothing while every bank feed and share accounts are switched off.

const os = require('os');
const { safeError } = require('../lib/safe-log');

// Finds jobs queued by another process, such as the old server during a deploy.
const FALLBACK_MS = 30 * 60 * 1000;
const RETRY_AFTER_ERROR_MS = 60 * 1000;

function createImportRunner({ worker, nextDueAt, onError = () => {}, now = () => Date.now(), fallbackMs = FALLBACK_MS, retryMs = RETRY_AFTER_ERROR_MS }) {
  let stopped = true;
  let timer = null;
  let draining = null;
  let wokenWhileDraining = false;

  function schedule(delay) {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(wake, delay);
    timer.unref?.();
  }

  async function drain() {
    let delay = fallbackMs;
    try {
      do {
        wokenWhileDraining = false;
        while (!stopped && (await worker.runOnce()).status !== 'idle') { /* next job */ }
      } while (wokenWhileDraining && !stopped);
      const due = stopped ? null : await nextDueAt();
      if (due) delay = Math.min(fallbackMs, Math.max(1000, new Date(due).getTime() - now()));
    } catch (error) {
      onError(error);
      delay = retryMs;
    }
    return delay;
  }

  /** Look for work now. Safe to call at any time; returns the current pass. */
  function wake() {
    if (stopped) return null;
    if (draining) { wokenWhileDraining = true; return draining; }
    clearTimeout(timer);
    draining = drain().then((delay) => {
      draining = null;
      // Woken after the last look for work but before this pass ended.
      schedule(wokenWhileDraining ? 0 : delay);
    });
    return draining;
  }

  function start() { stopped = false; return wake(); }

  /** Claims nothing more. A job already running keeps its lease until it ends or the process does. */
  function stop() { stopped = true; clearTimeout(timer); }

  return { start, stop, wake };
}

let runner = null;

/** Start in production when a bank feed or share accounts are on. Returns whether it started. */
function start({ env = process.env, build = buildRunner, registry = require('../lib/bank-feed-registry'), shareAccounts = require('../lib/share-accounts') } = {}) {
  stop();
  if (env.NODE_ENV !== 'production') return false;
  if (!shareAccounts.isEnabled() && !Object.keys(registry.DEFINITIONS).some((id) => registry.isEnabled(id))) return false;
  runner = build();
  runner.start();
  return true;
}

function buildRunner() {
  const jobs = require('../db/background-jobs');
  const monitoring = require('../lib/monitoring');
  const { createBackgroundWorker } = require('./background-worker');
  const { importHandlers } = require('./bankfeed-import-job');
  const queues = ['imports'];
  return createImportRunner({
    worker: createBackgroundWorker({
      jobs,
      queues,
      workerId: `web:${os.hostname()}:${process.pid}`,
      handlers: importHandlers,
      onJobError: (error, job) => {
        console.error('[imports] job failed:', job.job_type, safeError(error));
        monitoring.captureException(error, { tags: { job_type: String(job.job_type || 'unknown') } });
      },
    }),
    nextDueAt: () => jobs.nextDueAt(queues),
    onError: (error) => {
      console.error('[imports] runner error:', safeError(error));
      monitoring.captureException(error, { tags: { job_type: 'import-runner' } });
    },
  });
}

function stop() { runner?.stop(); runner = null; }

/** Tell the runner an import was queued. Does nothing where it isn't running. */
function wake() { runner?.wake(); }

module.exports = { createImportRunner, start, stop, wake };
