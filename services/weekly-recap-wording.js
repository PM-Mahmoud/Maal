'use strict';
// services/weekly-recap-wording.js: writes the words of the weekly recap with
// Claude overnight (HEL-413).
//
// Between 1am and 5am in Sydney it goes through the members with access, works
// out each one's facts for the last finished week (lib/recap-wording.js) and
// asks for the ones with new facts, checks the answers and saves them. Mondays carry most of the work; later nights only rewrite a week
// that late transactions have changed.
//
// The member's recap never waits for any of this: routes/briefs.js shows the
// rule-written words whenever there are no saved ones for exactly these facts.
//
// WEEKLY_RECAP_AI: "live" (the default) makes one normal call per member. "batch"
// sends Message Batches at half price; zero data retention does not cover those,
// so they are opt-in. "off" stops new writing and shows the rule-written words.
// Every 15 minutes, day and night, finished batches are read, checked, saved and
// deleted at Anthropic. In every mode a batch already sent is still collected and
// deleted, as long as ANTHROPIC_API_KEY is there.

const crypto = require('crypto');
const { safeError } = require('../lib/safe-log');
const monitoring = require('../lib/monitoring');
const { recapWindow } = require('../lib/weekly-recap');
const { recapFacts, recapMessages, parseWording, applyWording } = require('../lib/recap-wording');
const { CAP_REACHED } = require('../lib/ai-usage');

const FIRST_RUN_MS = 3 * 60 * 1000;
const EVERY_MS = 15 * 60 * 1000;
const PAGE = { batch: 500, live: 100 }; // a live page must finish well inside claimRun's 30 minutes
const MAX_PAGES = 20; // per look, so one look has an end
const AT_ONCE = 2; // members read at the same time; the database pool is small
const CALL = Object.freeze({ feature: 'weekly_recap', maxTokens: 700 });

function mode(env = process.env) {
  const value = String(env.WEEKLY_RECAP_AI || 'live').trim().toLowerCase();
  // An unreadable value must not send data the setting may have meant to stop.
  return ['batch', 'live'].includes(value) ? value : 'off';
}

function sydney(now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

const addDays = (iso, days) => new Date(new Date(iso + 'T00:00:00Z').getTime() + days * 86400000).toISOString().slice(0, 10);

/** The member's rows a recap is built from. Throws if any can't be read. */
async function readRows(userId, now) {
  const briefs = require('../db/briefs');
  const win = recapWindow(now);
  const [snapshots, transactions] = await Promise.all([
    briefs.getSnapshotsFrom(userId, addDays(win.start, -21)),
    briefs.getTransactionsBetween(userId, win.prevStart, win.end),
  ]);
  return { snapshots, transactions };
}

async function eachOf(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

function createRecapWriter(options = {}) {
  const env = options.env || process.env;
  const db = options.db || require('../db/weekly-recap-wording');
  const gateway = () => options.gateway || require('./gateway');
  const rowsFor = options.rowsFor || readRows;
  const hasAccess = options.hasAccess || ((u) => require('./digest').hasAccess(u));
  const report = options.report || ((e, step) => monitoring.captureException(e, { tags: { recap_step: step } }));
  const clock = options.now || (() => new Date());
  const retryWaits = options.retryWaits || [1000, 5000, 20000];
  let running = false;

  /**
   * Check and save one answer. The facts are worked out again, because only the
   * hash is stored; if they have changed since, the answer no longer fits.
   */
  async function save(requestId, text, now) {
    const request = await db.openRequest(requestId);
    if (!request) return false; // the account or its data was deleted meanwhile
    let wording = null;
    if (text) {
      const facts = recapFacts({ now, ...await rowsFor(request.user_id, now) });
      if (facts?.hash === request.request_hash) wording = parseWording(text, facts);
    }
    await db.finishRequest(requestId, wording);
    return Boolean(wording);
  }

  async function collect(now) {
    if (!gateway().batches.available()) return;
    for (let i = 0; i < MAX_PAGES; i++) {
      const run = await db.claimBatch();
      if (!run) return;
      try {
        if (run.status === 'sent') {
          const status = await gateway().batches.status(run.batchId);
          if (status === 'running') continue;
          if (status === 'gone') {
            await db.releaseRequests(run.id);
            await db.setRun(run.id, 'done');
            continue;
          }
          const answers = await gateway().batches.results(run.batchId, CALL);
          await db.setRun(run.id, 'collected'); // before saving: reading counts the tokens, so it happens once
          let written = 0;
          await eachOf(answers, async ([id, text]) => {
            try { if (await save(id, text, now)) written += 1; } catch (e) { console.error('[weekly-recap] could not save an answer:', safeError(e)); }
          });
          console.log(`[weekly-recap] batch collected: ${written} of ${answers.size} written`);
        }
        // Any the batch had no line for, or that a restart left unsaved.
        await db.releaseRequests(run.id);
        await gateway().batches.remove(run.batchId);
        await db.setRun(run.id, 'done');
      } catch (e) {
        console.error('[weekly-recap] could not collect a batch:', safeError(e));
        report(e, 'collect');
      }
    }
  }

  // The batch id is the only way to collect and delete a batch, so a database
  // blip must not lose it. If every try fails, the page is sent again and the
  // first batch, which can't be tied to a member, expires at Anthropic in 29 days.
  // The same goes for a server that dies between sending and saving.
  async function keepTrying(work) {
    for (const wait of retryWaits) {
      try { return await work(); } catch { await new Promise((r) => { setTimeout(r, wait); }); }
    }
    return work();
  }

  async function writePage(run, how, now) {
    const members = await db.membersAfter(run.afterUserId, PAGE[how]);
    if (members.length === PAGE[how]) await db.setPageEnd(run.id, Number(members[members.length - 1].id));
    const items = [];
    await eachOf(members.filter((u) => hasAccess(u)), async (user) => {
      try {
        const facts = recapFacts({ now, ...await rowsFor(user.id, now) });
        if (!facts) return;
        const id = crypto.randomUUID();
        const started = await db.startRequest({ userId: user.id, weekStart: facts.weekStart, runId: run.id, requestId: id, factsHash: facts.hash });
        if (started) items.push({ id, messages: recapMessages(facts) });
      } catch (e) {
        console.error('[weekly-recap] skipped a member:', safeError(e));
      }
    });
    if (!items.length) return db.setRun(run.id, 'done');
    if (how === 'batch') {
      const batchId = await gateway().batches.send(items, CALL);
      console.log(`[weekly-recap] batch sent: ${items.length} recaps, ${batchId}`); // first, so the id survives a failed save
      await keepTrying(() => db.setRun(run.id, 'sent', batchId));
      return undefined;
    }
    let written = 0;
    let failure = null;
    await eachOf(items, async ({ id, messages }) => {
      try {
        if (await save(id, await gateway().batches.single(messages, CALL), now)) written += 1;
      } catch (e) {
        failure = e;
        console.error('[weekly-recap] one recap was not written:', safeError(e));
      }
    });
    console.log(`[weekly-recap] written: ${written} of ${items.length}`);
    if (failure) throw failure; // the page is given again later, for the members still without words
    await db.releaseRequests(run.id);
    return db.setRun(run.id, 'done');
  }

  /** One look: collect what is ready, then, at night, write what is missing. Never rejects. */
  async function tick() {
    if (running) return;
    running = true;
    try {
      const now = clock();
      await collect(now);
      const how = mode(env);
      const { day, hour } = sydney(now);
      if (how === 'off' || hour < 1 || hour >= 5) return;
      if (!gateway().batches.available()) return;
      await db.releaseUnsent(day);
      await db.removeOld(recapWindow(now).start);
      for (let i = 0; i < MAX_PAGES; i++) {
        const run = await db.claimRun(day);
        if (!run) return;
        try {
          await writePage(run, how, now);
        } catch (e) {
          await db.releaseRequests(run.id);
          await db.setRun(run.id, 'failed');
          console.error('[weekly-recap] a page was not sent:', safeError(e));
          if (run.lastTry && e.code !== CAP_REACHED) report(e, 'send');
          return;
        }
      }
    } catch (e) {
      console.error('[weekly-recap] error:', safeError(e));
      report(e, 'tick');
    } finally {
      running = false;
    }
  }

  /**
   * The recap with its AI-written words, or as it was when there are none for
   * these facts. Never throws: the rule-written recap is always good enough.
   */
  async function withWording(userId, recap, rows, now) {
    const plain = { ...recap, aiWritten: false };
    if (mode(env) === 'off') return plain;
    try {
      const facts = recapFacts({ now, ...rows });
      const wording = facts && await db.getWording(userId, facts.weekStart, facts.hash);
      return wording ? applyWording(recap, wording, facts) : plain;
    } catch (e) {
      console.error('[weekly-recap] saved wording not used:', safeError(e));
      return plain;
    }
  }

  let timers = [];
  function stop() { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers = []; }
  /** Start the schedule. In production only, unless WEEKLY_RECAP_SCHEDULE=on. */
  function start() {
    if (env.NODE_ENV !== 'production' && env.WEEKLY_RECAP_SCHEDULE !== 'on') return false;
    stop();
    timers = [setTimeout(tick, FIRST_RUN_MS), setInterval(tick, EVERY_MS)];
    timers.forEach((t) => t.unref?.());
    return true;
  }

  return { tick, withWording, start, stop };
}

module.exports = { createRecapWriter, mode, sydney, ...createRecapWriter() };
