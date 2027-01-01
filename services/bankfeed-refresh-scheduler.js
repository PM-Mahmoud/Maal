'use strict';

// Keeps connected members' bank data current: about once a day it asks the
// provider for new transactions and queues an import. When the refresh finishes
// the provider's webhook queues a second import with the new data; the import
// queued here still runs if that webhook never arrives. An import that failed for
// good is queued again at the next sweep. Runs in the web server like
// services/snapshot-scheduler.js. Does nothing while the feed is off.
// Connected share accounts (lib/share-accounts.js) are collected the same way.

const connections = require('../db/provider-connections');
const importRuns = require('../db/import-runs');
const registry = require('../lib/bank-feed-registry');
const shareAccounts = require('../lib/share-accounts');
const { safeError } = require('../lib/safe-log');
const importRunner = require('./import-runner');

const FIRST_RUN_MS = 5 * 60 * 1000;
const EVERY_MS = 3 * 60 * 60 * 1000;
let timers = [];
let running = false;

async function sweep({
  connectionStore = connections, imports = importRuns, adapterFor = registry.adapterFor,
  isEnabled = registry.isEnabled, testEmails = registry.testEmails, now = () => new Date(),
  wakeImports = importRunner.wake, definitions = registry.DEFINITIONS, asksForRefresh = true,
} = {}) {
  if (running) return null;
  running = true;
  const result = { queued: 0, refreshed: 0, failed: 0 };
  try {
    for (const [provider, definition] of Object.entries(definitions)) {
      const adapter = adapterFor(provider);
      if (!isEnabled(provider) || (asksForRefresh && !adapter.requestRefresh) || !adapter.isConfigured()) continue;
      for (const connection of await connectionStore.listDueForRefresh(provider, testEmails())) {
        try {
          if (asksForRefresh && await adapter.requestRefresh(connection)) result.refreshed += 1;
        } catch (error) {
          console.error('[bank-feeds] refresh request failed:', provider, safeError(error));
        }
        try {
          await imports.enqueueImportRun(connection.user_id, {
            provider, requestKey: `daily:${now().toISOString().slice(0, 13)}`, jobType: definition.jobType,
          });
          result.queued += 1;
          wakeImports();
        } catch (error) {
          result.failed += 1;
          console.error('[bank-feeds] daily import could not be queued:', provider, safeError(error));
        }
      }
    }
    return result;
  } catch (error) {
    console.error('[bank-feeds] daily refresh error:', safeError(error));
    return null;
  } finally {
    running = false;
  }
}

/** Banks, then share accounts. SnapTrade reads the brokers by itself each day, so we only collect. */
async function sweepAll() {
  await sweep();
  const { DEFINITIONS, adapterFor, isEnabled, testEmails } = shareAccounts;
  await sweep({ definitions: DEFINITIONS, adapterFor, isEnabled, testEmails, asksForRefresh: false });
}

/** Start the schedule, in production only. */
function start({ env = process.env, run = sweepAll } = {}) {
  if (env.NODE_ENV !== 'production') return false;
  stop();
  const first = setTimeout(() => { run(); }, FIRST_RUN_MS);
  const every = setInterval(() => { run(); }, EVERY_MS);
  first.unref?.(); every.unref?.();
  timers = [first, every];
  return true;
}

function stop() { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; }

module.exports = { start, stop, sweep, sweepAll, EVERY_MS };
