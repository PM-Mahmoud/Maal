'use strict';
// Deterministic tests for services/snapshot-scheduler.js (no database, no timers left running).
const assert = require('assert');
const scheduler = require('../services/snapshot-scheduler');

(async () => {
  // Off outside production unless asked for; off when switched off.
  assert.equal(scheduler.start({ env: { NODE_ENV: 'development' } }), false);
  assert.equal(scheduler.start({ env: { NODE_ENV: 'production', DAILY_SNAPSHOTS: 'off' } }), false);
  assert.equal(scheduler.start({ env: { NODE_ENV: 'production' }, run: () => {} }), true);
  scheduler.stop();
  assert.equal(scheduler.start({ env: { NODE_ENV: 'test', DAILY_SNAPSHOTS: 'on' }, run: () => {} }), true);
  scheduler.stop();
  assert.ok(scheduler.EVERY_MS < 24 * 60 * 60 * 1000, 'runs more than once a day');

  // A sweep returns the capture result.
  assert.deepEqual(await scheduler.sweep({ capture: async () => ({ captured: 3, failed: 0 }) }), { captured: 3, failed: 0 });

  // Overlapping sweeps: the second is skipped while the first runs.
  let release;
  const slow = scheduler.sweep({ capture: () => new Promise((r) => { release = () => r({ captured: 1, failed: 0 }); }) });
  assert.equal(await scheduler.sweep({ capture: async () => ({ captured: 9, failed: 0 }) }), null);
  release();
  assert.deepEqual(await slow, { captured: 1, failed: 0 });

  // A failing capture is logged and swallowed.
  const err = console.error; console.error = () => {};
  try { assert.equal(await scheduler.sweep({ capture: async () => { throw new Error('db down'); } }), null); }
  finally { console.error = err; }

  console.log('snapshot-scheduler tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
