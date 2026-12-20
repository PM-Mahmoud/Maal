'use strict';
// services/au-library-scheduler.js — keeps the AU library fresh from inside
// the web server (advisor plan step 5). Checks every 6 hours whether a refresh
// is due: the library is empty, the last check is a week old, or it is 1 July,
// 20 March or 20 September in Sydney (new financial year, and the March and
// September indexation of Centrelink rates) and today's refresh has not run.
// A Postgres advisory lock lets only one instance refresh at a time.
// When a page behind a reviewed constant changes, the constants drift check
// runs against the library's copy and logs anything a person should review.
// Off unless in production with Azure embeddings, or when AU_LIBRARY_REFRESH=off.
const { safeError } = require('../lib/safe-log');

const FIRST_CHECK_MS = 10 * 60 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const KEY_DATES = ['07-01', '03-20', '09-20'];
const LOCK_KEY = 7_316_001; // pg_try_advisory_lock key for the library refresh
let timers = [];
let running = false;

/** 'YYYY-MM-DD' in Sydney for a Date. */
function sydneyDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Whether a refresh is due at `now`, given the time of the last page check (or null). */
function isDue(now, lastCheck) {
  if (!lastCheck) return true;
  const last = new Date(lastCheck);
  if (now - last >= WEEK_MS) return true;
  const today = sydneyDate(now);
  return KEY_DATES.includes(today.slice(5)) && sydneyDate(last) < today;
}

async function lastCheck(pool) {
  const { rows } = await pool.query('SELECT MAX(fetched_at) AS last FROM au_library_pages');
  return rows[0] ? rows[0].last : null;
}

async function tick({ now = new Date(), pool = require('../db/pool'), refresh, drift, log = console.log } = {}) {
  if (running) return null;
  running = true;
  let client;
  try {
    if (!isDue(now, await lastCheck(pool))) return { skipped: 'not due' };
    client = await pool.connect();
    const { rows } = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY]);
    if (!rows[0].locked) return { skipped: 'another instance is refreshing' };
    try {
      const run = refresh || ((o) => require('./au-library').refresh(o));
      const counts = await run({ log: () => {} });
      log(`[au-library] refresh: ${counts.changed} changed, ${counts.unchanged} unchanged, ${counts.failed} failed, ${counts.gone} gone`);
      if (counts.gone || counts.failed) console.warn(`[au-library] ${counts.gone} gone and ${counts.failed} failed pages: run scripts/refresh-au-library.js --report`);
      const { TOPICS, runDriftCheck } = require('./constants-audit');
      const watched = new Set(TOPICS.map((t) => t.page));
      const changedSources = (counts.changedUrls || []).filter((u) => watched.has(u));
      // A first fill changes every page, so the drift check runs then too.
      if (changedSources.length) await (drift || runDriftCheck)();
      return { ...counts, changedSources };
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    }
  } catch (e) {
    console.error('[au-library] scheduled refresh error:', safeError(e));
    return null;
  } finally {
    client?.release();
    running = false;
  }
}

/** Start the schedule. Off unless in production with embeddings, or when AU_LIBRARY_REFRESH=off. */
function start({ env = process.env, run = tick, hasEmbeddings = () => require('./embeddings').hasEmbeddings() } = {}) {
  if (env.AU_LIBRARY_REFRESH === 'off') return false;
  if (env.NODE_ENV !== 'production' && env.AU_LIBRARY_REFRESH !== 'on') return false;
  if (!hasEmbeddings()) return false;
  stop();
  const first = setTimeout(() => { run(); }, FIRST_CHECK_MS);
  const every = setInterval(() => { run(); }, EVERY_MS);
  first.unref?.(); every.unref?.();
  timers = [first, every];
  return true;
}

function stop() { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; }

module.exports = { start, stop, tick, isDue, sydneyDate, EVERY_MS, FIRST_CHECK_MS, KEY_DATES };
