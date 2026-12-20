'use strict';
// Deterministic tests for lib/quick-score.js — the free /score calculator maths
// that we email to people. Also checks the server formula still matches the
// client calculator in views/score.ejs, so the emailed score equals the one
// shown on screen.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { computeQuickScore, sanitiseInputs, scoreBand, superTargetForAge, ASFA_ON_TRACK, ASFA_ON_TRACK_SOURCE } = require('../lib/quick-score');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

console.log('\nquick score (free /score calculator)');

const DEFAULTS = { age: 35, income: 95000, assets: 250000, debts: 80000, superBalance: 90000 };

test('default answers: worked example', () => {
  // savings: 170k / (95k × 35/5 = 665k) = 25.6 · debt: 1 − 80/250 = 68
  // super: 90k / 119k (on track for ASFA comfortable @35) = 75.6 · trajectory: 250k / 285k = 87.7 · protection 55
  // total = 6.39 + 17 + 15.13 + 13.16 + 8.25 = 59.93 → 60
  const r = computeQuickScore(DEFAULTS);
  assert.strictEqual(r.total, 60);
  assert.strictEqual(r.band, 'Steady');
  assert.strictEqual(r.netWorth, 170000);
  assert.deepStrictEqual(r.pillars.map((p) => p.score), [26, 68, 76, 88, 55]);
  assert.deepStrictEqual(r.helping, [
    'Wealth Trajectory is growing faster than your income alone would suggest.',
    'Superannuation is tracking well against the ASFA benchmark for your age.',
  ]);
  assert.strictEqual(r.holdingBack.length, 2);
  assert.ok(r.holdingBack[0].startsWith('Savings & Net Worth'));
  assert.strictEqual(r.nextSteps.length, 3);
});

test('super targets: ASFA on-track table scaled to the current comfortable lump sum', () => {
  // Source shape: ASFA Research Note (Nov 2023), $65k wage, goal $595k at 67.
  // Scaled to the reviewed constant (ASFA Feb 2026: $630k single), nearest $1,000.
  const { getConstants } = require('../lib/au-constants');
  const goal = getConstants().asfa.comfortableSingle;
  assert.strictEqual(goal, 630000);
  assert.strictEqual(ASFA_ON_TRACK_SOURCE[67], 595000);
  for (const age of Object.keys(ASFA_ON_TRACK_SOURCE)) {
    const expected = Math.round(ASFA_ON_TRACK_SOURCE[age] * goal / 595000 / 1000) * 1000;
    assert.strictEqual(ASFA_ON_TRACK[age], expected, 'age ' + age);
  }
  assert.strictEqual(superTargetForAge(67), goal);
  assert.strictEqual(superTargetForAge(85), goal);
  assert.strictEqual(superTargetForAge(60), 470000);
  assert.strictEqual(superTargetForAge(34), 109600); // 72k + 4/5 × (119k − 72k)
  assert.strictEqual(superTargetForAge(16), 8000);
  // Never above the goal at 67, and rising with age.
  let prev = 0;
  for (let a = 16; a <= 100; a++) {
    const t = superTargetForAge(a);
    assert.ok(t >= prev && t <= goal, 'age ' + a);
    prev = t;
  }
});

test('pillars are clamped to 0–100 and protection is a fixed estimate', () => {
  const rich = computeQuickScore({ age: 30, income: 100000, assets: 5e6, debts: 0, superBalance: 1e6 });
  rich.pillars.forEach((p) => assert.ok(p.score >= 0 && p.score <= 100, p.key));
  assert.strictEqual(rich.pillars.find((p) => p.key === 'protection').score, 55);
  const broke = computeQuickScore({ age: 40, income: 60000, assets: 10000, debts: 90000, superBalance: 0 });
  broke.pillars.forEach((p) => assert.ok(p.score >= 0 && p.score <= 100, p.key));
  assert.ok(broke.netWorth < 0);
});

test('garbage input is sanitised, never NaN', () => {
  const s = sanitiseInputs({ age: 'abc', income: -5, assets: 'NaN', debts: Infinity, superBalance: '1e20' });
  assert.deepStrictEqual(s, { age: 35, income: 0, assets: 0, debts: 0, superBalance: 1e9 });
  assert.strictEqual(sanitiseInputs({ age: 7 }).age, 16);
  assert.strictEqual(sanitiseInputs({ age: 150 }).age, 100);
  const r = computeQuickScore({ email: 'x', foo: 'bar' });
  assert.ok(Number.isInteger(r.total));
});

test('score bands', () => {
  assert.strictEqual(scoreBand(80), 'Excellent');
  assert.strictEqual(scoreBand(65), 'Strong');
  assert.strictEqual(scoreBand(50), 'Steady');
  assert.strictEqual(scoreBand(35), 'Stretched');
  assert.strictEqual(scoreBand(34), 'At risk');
});

test('the browser runs the same file (no mirrored formula to drift)', () => {
  // lib/quick-score.js is served as-is to the /score page (routes/score.js).
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'quick-score.js'), 'utf8');
  const win = {};
  vm.runInNewContext(src, { self: win });
  assert.ok(win.HMQuickScore, 'quick-score.js must set self.HMQuickScore without module/require');
  const c = { age: 52, income: 180000, assets: 1400000, debts: 400000, superBalance: 610000 };
  assert.strictEqual(win.HMQuickScore.computeQuickScore(c).total, computeQuickScore(c).total);
  const page = fs.readFileSync(path.join(__dirname, '..', 'views', 'score.ejs'), 'utf8');
  assert.ok(page.includes('/score/quick-score.js'), 'views/score.ejs must load /score/quick-score.js');
  assert.ok(!/function computeScore\(/.test(page), 'views/score.ejs must not carry its own copy of the formula');
});

test('label and sentence parts rebuild the emailed sentences', () => {
  const r = computeQuickScore(DEFAULTS);
  assert.deepStrictEqual(r.helpingParts.map((x) => x.label + x.text), r.helping);
  assert.deepStrictEqual(r.holdingBackParts.map((x) => x.label + x.text), r.holdingBack);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
