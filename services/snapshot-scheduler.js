// services/snapshot-scheduler.js — records each member's daily net-worth
// snapshot from inside the web server, so balance history (Investments
// overview chart, net worth trend, weekly recap) fills in without an external
// cron calling /internal/digest/run. Runs a few minutes after start-up, then
// every 3 hours. recordSnapshot inserts with ON CONFLICT (user_id, snap_date)
// DO NOTHING, so repeat sweeps, restarts or more than one instance write at
// most one row per member per day. The digest sweep still captures them too.
const { safeError } = require('../lib/safe-log');

const FIRST_RUN_MS = 2 * 60 * 1000;
const EVERY_MS = 3 * 60 * 60 * 1000;
let timers = [];
let running = false;

async function sweep({ capture = () => require('./daily-snapshots').captureDailySnapshots() } = {}) {
  if (running) return null;
  running = true;
  try {
    const result = await capture();
    if (result && result.failed) console.error(`[snapshots] daily sweep: ${result.captured} captured, ${result.failed} failed`);
    return result;
  } catch (e) {
    console.error('[snapshots] daily sweep error:', safeError(e));
    return null;
  } finally {
    running = false;
  }
}

/** Start the schedule. Off unless in production, or when DAILY_SNAPSHOTS=off. */
function start({ env = process.env, run = sweep } = {}) {
  if (env.DAILY_SNAPSHOTS === 'off') return false;
  if (env.NODE_ENV !== 'production' && env.DAILY_SNAPSHOTS !== 'on') return false;
  stop();
  const first = setTimeout(() => { run(); }, FIRST_RUN_MS);
  const every = setInterval(() => { run(); }, EVERY_MS);
  first.unref?.(); every.unref?.();
  timers = [first, every];
  return true;
}

function stop() { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; }

module.exports = { start, stop, sweep, EVERY_MS, FIRST_RUN_MS };
