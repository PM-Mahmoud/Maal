'use strict';
// HEL-182: the daily sweep emails each member once a day, however often the
// scheduler calls it, and the route answers without waiting for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runDailyDigest } = require('../services/digest');
const { createDailySweep } = require('../services/daily-sweep');

// Stands in for usage_counters: 'pending' until marked as sent.
function claims() {
  const rows = new Map();
  return {
    rows,
    claimDigest: async (id, day) => { const k = `${id}|${day}`; if (rows.has(k)) return false; rows.set(k, 'pending'); return true; },
    markDigestSent: async (id, day) => { rows.set(`${id}|${day}`, 'sent'); },
    releaseDigest: async (id, day) => { rows.delete(`${id}|${day}`); },
  };
}
const USERS = [1, 2, 3].map((id) => ({ id, email: `m${id}@example.com` }));

function sweep(db, { send, today = '2026-12-24', shouldStop } = {}) {
  return runDailyDigest({ listUsers: async () => USERS, modelFor: async () => ({}), db, today, send, shouldStop });
}

async function quietly(fn) {
  const { error, log } = console;
  console.error = () => {}; console.log = () => {};
  try { return await fn(); } finally { console.error = error; console.log = log; }
}

test('a second sweep the same day sends nothing; the next day sends again', async () => {
  const db = claims();
  const sent = [];
  const send = async (u, _m, { idempotencyKey }) => { sent.push(idempotencyKey); };
  assert.deepEqual(await sweep(db, { send }), { candidates: 3, sent: 3, failed: 0, alreadySent: 0 });
  assert.deepEqual(await sweep(db, { send }), { candidates: 3, sent: 0, failed: 0, alreadySent: 3 });
  assert.equal((await sweep(db, { send, today: '2026-12-25' })).sent, 3);
  assert.equal(new Set(sent).size, 6, 'one provider key per member per day');
  assert.ok(sent.includes('daily-digest-1-2026-12-24'));
});

test('a failed send is released, and only that member is retried with the same key', async () => {
  const db = claims();
  const keys = [];
  let down = true;
  const send = async (u, _m, { idempotencyKey }) => {
    if (u.id === 2) { keys.push(idempotencyKey); if (down) throw new Error('Request timeout'); }
  };
  await quietly(async () => {
    assert.deepEqual(await sweep(db, { send }), { candidates: 3, sent: 2, failed: 1, alreadySent: 0 });
    down = false;
    assert.deepEqual(await sweep(db, { send }), { candidates: 3, sent: 1, failed: 0, alreadySent: 2 });
  });
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
});

test('no email goes out when the claim cannot be written', async () => {
  let sends = 0;
  const db = { claimDigest: async () => { throw new Error('db down'); }, releaseDigest: async () => assert.fail('nothing to release') };
  const result = await quietly(() => sweep(db, { send: async () => { sends++; } }));
  assert.equal(result.failed, 3);
  assert.equal(sends, 0);
});

test('a member is only marked as sent once the email has gone', async () => {
  const db = claims();
  const during = [];
  await sweep(db, { send: async (u) => { during.push(db.rows.get(`${u.id}|2026-12-24`)); } });
  assert.deepEqual(during, ['pending', 'pending', 'pending']);
  assert.deepEqual([...db.rows.values()], ['sent', 'sent', 'sent']);
});

test('a repeat the provider refuses as already sent counts as sent; other 409s do not', async () => {
  const refuse = (providerError) => async () => { throw Object.assign(new Error('refused'), { status: 409, providerError }); };
  const db = claims();
  assert.deepEqual(await sweep(db, { send: refuse('invalid_idempotent_request') }), { candidates: 3, sent: 0, failed: 0, alreadySent: 3 });
  assert.deepEqual([...db.rows.values()], ['sent', 'sent', 'sent']);
  const busy = claims();
  assert.equal((await quietly(() => sweep(busy, { send: refuse('concurrent_idempotent_requests') }))).failed, 3);
  assert.equal(busy.rows.size, 0);
});

test('a failure to record a sent email never releases it for a second send', async () => {
  const db = { ...claims(), markDigestSent: async () => { throw new Error('db down'); }, releaseDigest: async () => assert.fail('must not release') };
  assert.equal((await quietly(() => sweep(db, { send: async () => {} }))).sent, 3);
});

test('a stopping server finishes the email in hand and starts no more', async () => {
  const db = claims();
  let stopping = false;
  const result = await sweep(db, { send: async () => { stopping = true; }, shouldStop: () => stopping });
  assert.equal(result.sent, 1);
  assert.equal(db.rows.size, 1);
});

// Stands in for db/background-jobs.js, without the waits between attempts.
function jobTable() {
  const rows = [];
  const find = (id) => rows.find((r) => r.id === id);
  return {
    rows,
    enqueueJob: async ({ jobType, idempotencyKey, payload, maxAttempts }) => {
      let row = rows.find((r) => r.key === idempotencyKey);
      if (!row) { row = { id: rows.length + 1, key: idempotencyKey, job_type: jobType, payload, status: 'queued', attempts: 0, max_attempts: maxAttempts, created_at: new Date(), due: 0 }; rows.push(row); }
      return { ...row };
    },
    claimNextJob: async () => { const r = rows.find((x) => x.status === 'queued' && x.due <= Date.now()); if (!r) return null; r.status = 'running'; r.attempts++; return { ...r }; },
    msUntilNextJob: async () => { const open = rows.filter((r) => r.status === 'queued'); return open.length ? Math.max(0, Math.min(...open.map((r) => r.due)) - Date.now()) : null; },
    heartbeatJob: async () => true,
    completeJob: async (id, _w, result) => Object.assign(find(id), { status: 'succeeded', result }),
    failJob: async (id) => { const r = find(id); r.status = r.attempts >= r.max_attempts ? 'dead' : 'queued'; return r; },
  };
}

test('a request answers before the work ends, and an overlapping one starts nothing', async () => {
  const jobs = jobTable();
  let release;
  const slow = createDailySweep({ jobs, steps: [['slow', () => new Promise((r) => { release = r; })]] });
  await quietly(async () => {
    assert.deepEqual(await slow.request('2026-12-24'), { started: true });
    while (!release) await new Promise(setImmediate);
    assert.deepEqual(await slow.request('2026-12-24'), { started: false });
    release('done');
    await slow.drain();
    assert.deepEqual(jobs.rows.map((r) => [r.key, r.status]), [['2026-12-24', 'succeeded']]);
    // Once it has ended, a call the same day looks for anyone missed.
    release = null;
    assert.deepEqual(await slow.request('2026-12-24'), { started: true });
    while (!release) await new Promise(setImmediate);
    release();
    await slow.drain();
    assert.equal(jobs.rows.length, 2);
  });
  await slow.stop();
});

test('one failed step does not stop the rest, and the job is tried again until it works', async () => {
  const jobs = jobTable();
  const ran = [];
  let broken = true;
  const s = createDailySweep({ jobs, steps: [
    ['broken', async () => { if (broken) { broken = false; throw new Error('nope'); } }],
    ['last', async ({ today }) => { ran.push(today); }],
  ] });
  await quietly(async () => { await s.request('2026-12-24'); await s.drain(); });
  assert.deepEqual(ran, ['2026-12-24', '2026-12-24']);
  assert.deepEqual([jobs.rows[0].status, jobs.rows[0].attempts], ['succeeded', 2]);
  await s.stop();
});

test('an address that always fails is tried a fixed number of times, then the day ends', async () => {
  const jobs = jobTable();
  const s = createDailySweep({ jobs, steps: [['digest', async () => ({ sent: 0, alreadySent: 2, failed: 1 })]] });
  await quietly(async () => { await s.request('2026-12-24'); await s.drain(); });
  assert.deepEqual([jobs.rows[0].status, jobs.rows[0].attempts], ['succeeded', 8]);
  await s.stop();
});

test('members another step could not reach are tried again too', async () => {
  const jobs = jobTable();
  let tries = 0;
  const s = createDailySweep({ jobs, steps: [['renewals', async () => ({ sent: 0, failed: ++tries < 3 ? 1 : 0 })]] });
  await quietly(async () => { await s.request('2026-12-24'); await s.drain(); });
  assert.deepEqual([jobs.rows[0].status, tries], ['succeeded', 3]);
  await s.stop();
});

test('when nobody can be reached, the job ends dead rather than succeeded', async () => {
  const jobs = jobTable();
  const s = createDailySweep({ jobs, steps: [['digest', async () => ({ sent: 0, alreadySent: 0, failed: 3 })]] });
  await quietly(async () => { await s.request('2026-12-24'); await s.drain(); });
  assert.deepEqual([jobs.rows[0].status, jobs.rows[0].attempts], ['dead', 8]);
  await s.stop();
});

test('a new server that finds a job waiting out a retry comes back when it is due', async () => {
  const jobs = jobTable();
  await jobs.enqueueJob({ jobType: 'daily_sweep', idempotencyKey: '2026-12-24', payload: { day: '2026-12-24' }, maxAttempts: 8 });
  Object.assign(jobs.rows[0], { attempts: 6, due: Date.now() + 300 });
  let ran = 0;
  const s = createDailySweep({ jobs, steps: [['one', async () => { ran++; }]] });
  await quietly(async () => {
    await s.drain(); // the look after start-up: too early
    assert.equal(ran, 0);
    for (let i = 0; i < 60 && jobs.rows[0].status !== 'succeeded'; i++) await new Promise((r) => { setTimeout(r, 50); });
  });
  assert.equal(ran, 1);
  await s.stop();
});

test('a job saved while an empty look is finishing still runs', async () => {
  const jobs = jobTable();
  let ran = 0;
  const s = createDailySweep({ jobs, steps: [['one', async () => { ran++; }]] });
  const { msUntilNextJob } = jobs;
  let requested = null;
  jobs.msUntilNextJob = async () => {
    const answer = await msUntilNextJob();
    if (!requested) { requested = s.request('2026-12-24'); await requested; }
    return answer;
  };
  await quietly(() => s.drain());
  assert.deepEqual(await requested, { started: true });
  assert.equal(ran, 1);
  await s.stop();
});

test('a sweep more than 12 hours old is dropped, not emailed late', async () => {
  const jobs = jobTable();
  await jobs.enqueueJob({ jobType: 'daily_sweep', idempotencyKey: '2026-12-23', payload: { day: '2026-12-23' }, maxAttempts: 8 });
  jobs.rows[0].created_at = new Date(Date.now() - 13 * 3600 * 1000);
  const s = createDailySweep({ jobs, steps: [['one', async () => assert.fail('must not run')]] });
  await quietly(() => s.drain());
  assert.equal(jobs.rows[0].status, 'dead'); // so the admin dashboard counts it
  await s.stop();
});

test('a request that cannot be saved rejects, so the scheduler sees it', async () => {
  const s = createDailySweep({ jobs: { ...jobTable(), enqueueJob: async () => { throw new Error('db down'); } }, steps: [] });
  await assert.rejects(s.request('2026-12-24'), /db down/);
});
