// services/zakat-reminder-scheduler.js — sends zakat date reminders from inside
// the web server, so they don't depend on an external cron being set up.
// Runs a few minutes after start-up, then every 6 hours. Each reminder is
// claimed atomically in the database before it is sent (db/zakat.js
// claimReminder), so restarts, overlapping sweeps or more than one instance
// never send the same reminder twice. The /internal/digest/run sweep still
// sends them too; whichever runs first wins.
const { safeError } = require('../lib/safe-log');

const FIRST_RUN_MS = 3 * 60 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;
let timers = [];
let running = false;

async function sweep({ sendDueReminders = require('./zakat-api').sendDueReminders } = {}) {
  if (running) return null;
  running = true;
  try {
    const result = await sendDueReminders();
    if (result && (result.sent || result.failed)) console.log(`[zakat] reminder sweep: ${result.sent} sent, ${result.failed} failed`);
    return result;
  } catch (e) {
    console.error('[zakat] reminder sweep error:', safeError(e));
    return null;
  } finally {
    running = false;
  }
}

/** Start the schedule. Off unless in production, or when ZAKAT_REMINDERS=off. */
function start({ env = process.env } = {}) {
  if (env.ZAKAT_REMINDERS === 'off') return false;
  if (env.NODE_ENV !== 'production' && env.ZAKAT_REMINDERS !== 'on') return false;
  stop();
  const first = setTimeout(() => { sweep(); }, FIRST_RUN_MS);
  const every = setInterval(() => { sweep(); }, EVERY_MS);
  first.unref?.(); every.unref?.();
  timers = [first, every];
  return true;
}

function stop() { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; }

module.exports = { start, stop, sweep, EVERY_MS };
