'use strict';

// test/score-snapshots.test.js
// Deterministic tests for db/score-snapshots.js shapeScoreSnapshotHistory() —
// the pure function behind GET /api/v1/score's daily history series (React
// dashboard score chart). No DB needed; per CLAUDE.md's hard rule, score-
// related data shaping is tested.

const assert = require('assert');
const { shapeScoreSnapshotHistory, previousMethodScore } = require('../db/score-snapshots');
const { METHODOLOGY } = require('../lib/score-formula');

// Rows as stored today: each part carries the formula it was scored with.
const now = (row) => ({ pillars: [{ key: 'savings', score: 80, method: METHODOLOGY }, { key: 'protection', score: null, method: METHODOLOGY }], ...row });
const parts = { savings: 80, protection: null };

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

console.log('\nshapeScoreSnapshotHistory');

test('empty / nullish input returns []', () => {
  assert.deepStrictEqual(shapeScoreSnapshotHistory([]), []);
  assert.deepStrictEqual(shapeScoreSnapshotHistory(null), []);
  assert.deepStrictEqual(shapeScoreSnapshotHistory(undefined), []);
});

test('maps rows to { value, at, parts }, preserving DB order (oldest first)', () => {
  const rows = [
    now({ snap_date: '2026-07-01', score: 60 }),
    now({ snap_date: '2026-07-02', score: 62 }),
    now({ snap_date: '2026-07-03', score: 65 }),
  ];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [
    { value: 60, at: '2026-07-01', parts },
    { value: 62, at: '2026-07-02', parts },
    { value: 65, at: '2026-07-03', parts },
  ]);
});

test('coerces BIGINT/string scores to numbers', () => {
  const rows = [now({ snap_date: '2026-07-01', score: '74' })];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [{ value: 74, at: '2026-07-01', parts }]);
});

test('drops rows with a null score', () => {
  const rows = [
    now({ snap_date: '2026-07-01', score: 50 }),
    now({ snap_date: '2026-07-02', score: null }),
    now({ snap_date: '2026-07-03', score: 55 }),
  ];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [
    { value: 50, at: '2026-07-01', parts },
    { value: 55, at: '2026-07-03', parts },
  ]);
});

test('drops rows whose score is non-numeric junk', () => {
  const rows = [
    now({ snap_date: '2026-07-01', score: 'abc' }),
    now({ snap_date: '2026-07-02', score: 40 }),
  ];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [{ value: 40, at: '2026-07-02', parts }]);
});

test('a zero score is kept (0 is a valid score, not missing data)', () => {
  const rows = [now({ snap_date: '2026-07-01', score: 0 })];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [{ value: 0, at: '2026-07-01', parts }]);
});

const old = (snap_date, score) => ({ snap_date, score, pillars: [{ key: 'savings', score: 40, weight: 0.25 }] });

test('scores from an earlier formula never join the series', () => {
  const rows = [old('2026-07-01', 60), { snap_date: '2026-07-02', score: 61, pillars: null }, now({ snap_date: '2026-07-03', score: 72 })];
  assert.deepStrictEqual(shapeScoreSnapshotHistory(rows), [{ value: 72, at: '2026-07-03', parts }]);
});

test('the last score from the earlier formula is offered for 60 days', () => {
  const rows = [old('2026-07-01', 60), old('2026-07-05', 64), now({ snap_date: '2026-07-06', score: 72 })];
  const p = previousMethodScore(rows, new Date('2026-07-20T00:00:00Z'));
  assert.strictEqual(p.score, 64);
  assert.strictEqual(previousMethodScore(rows, new Date('2026-10-20T00:00:00Z')), null);
  assert.strictEqual(previousMethodScore([now({ snap_date: '2026-07-06', score: 72 })], new Date('2026-07-20T00:00:00Z')), null);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
