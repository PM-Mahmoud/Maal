'use strict';
// HEL-182: the daily sweep emails each member once a day, however often the
// scheduler calls it, and the route answers without waiting for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { runDailyDigest } = require('../services/digest');
const { startDailySweep } = require('../services/daily-sweep');

// Stands in for usage_counters' primary key (user_id, feature, period).
function claims() {
  const rows = new Set();
  return {
    rows,
    claimDigest: async (id, day) => { const k = `${id}|${day}`; if (rows.has(k)) return false; rows.add(k); return true; },
    releaseDigest: async (id, day) => { rows.delete(`${id}|${day}`); },
  };
}
const USERS = [1, 2, 3].map((id) => ({ id, email: `m${id}@example.com` }));

function sweep(db, { send, today = '2026-12-24' } = {}) {
  return runDailyDigest({ listUsers: async () => USERS, modelFor: async () => ({}), db, today, send });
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

test('the sweep starts without waiting, refuses an overlap, and one failed step does not stop the rest', async () => {
  let release;
  const ran = [];
  await quietly(async () => {
    const first = startDailySweep([
      ['slow', () => new Promise((r) => { release = r; })],
      ['broken', async () => { ran.push('broken'); throw new Error('nope'); }],
      ['last', async () => { ran.push('last'); return { sent: 1 }; }],
    ]);
    assert.ok(first instanceof Promise);
    assert.deepEqual(ran, []);
    assert.equal(startDailySweep([['other', async () => { ran.push('other'); }]]), false);
    release('done');
    assert.deepEqual(await first, { slow: 'done', broken: { error: true }, last: { sent: 1 } });
    assert.deepEqual(ran, ['broken', 'last']);
    assert.ok(await startDailySweep([]), 'free again once it has finished');
  });
});
