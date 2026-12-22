'use strict';

// shared/motion.mjs: the figures the signature animations land on, and which
// goals get the "goal reached" animation. No DB, no network.
const assert = require('node:assert/strict');
const test = require('node:test');

test('a running total starts at 0, dips for a debt and ends exactly on the sum', async () => {
  const { runningTotal } = await import('../shared/motion.mjs');
  const parts = [79228, 80082, 43210, -18200];
  const starts = [0.15, 0.5, 0.85, 1.35];
  assert.equal(runningTotal(parts, 0, starts), 0);
  assert.equal(runningTotal(parts, 1.3, starts), 202520); // all assets in, debt not yet
  assert.equal(runningTotal(parts, 1.75, starts), 184320); // the homepage net worth
  assert.equal(runningTotal([1200, 720, 220], 9, [0, 0, 0]), 2140); // the homepage answer
});

test('easing stays between 0 and 1 and reaches both ends', async () => {
  const { easeOut, easeBoth } = await import('../shared/motion.mjs');
  for (const f of [easeOut, easeBoth]) {
    assert.equal(f(-1, 0, 1), 0);
    assert.equal(f(2, 0, 1), 1);
    const mid = f(0.5, 0, 1);
    assert.ok(mid > 0 && mid < 1);
  }
});

test('a goal is celebrated once, only when it was open before', async () => {
  const { goalsJustReached } = await import('../shared/motion.mjs');
  const goals = [
    { id: '1', reached: true, progress_pct: 100, archived: false },
    { id: '2', reached: false, progress_pct: 40, archived: false },
    { id: '3', reached: true, progress_pct: 100, archived: true },
    { id: '4', reached: true, progress_pct: 75, archived: false }, // marked as reached early
  ];
  assert.deepEqual(goalsJustReached(goals, null), { play: [], open: ['2'] }); // first visit: old wins stay quiet
  assert.deepEqual(goalsJustReached(goals, ['1', '2', '3', '4']), { play: ['1'], open: ['2'] });
  assert.deepEqual(goalsJustReached(goals, ['2']).play, []); // second visit
});
