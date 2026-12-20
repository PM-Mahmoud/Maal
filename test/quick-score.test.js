'use strict';
// Deterministic tests for lib/quick-score.js — the free /score calculator maths
// that we email to people. Also checks the server formula still matches the
// client calculator in views/score.ejs, so the emailed score equals the one
// shown on screen.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { computeQuickScore, sanitiseInputs, scoreBand, ASFA_BENCHMARKS } = require('../lib/quick-score');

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
  // super: 90k / 118k (ASFA @35) = 76.3 · trajectory: 250k / 285k = 87.7 · protection 55
  // total = 6.39 + 17 + 15.25 + 13.16 + 8.25 = 60.05 → 60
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

test('super targets rise with age and end at the ASFA lump sum at 67', () => {
  const ages = Object.keys(ASFA_BENCHMARKS).map(Number);
  ages.slice(1).forEach((a, i) => assert.ok(ASFA_BENCHMARKS[a] > ASFA_BENCHMARKS[ages[i]], `age ${a}`));
  assert.strictEqual(ASFA_BENCHMARKS[67], 630000);
  assert.strictEqual(Math.max(...Object.values(ASFA_BENCHMARKS)), 630000);
  const superAt = (age, superBalance) => computeQuickScore({ ...DEFAULTS, age, superBalance })
    .pillars.find((p) => p.key === 'super').score;
  assert.strictEqual(superAt(60, 496500), 100);
  assert.strictEqual(superAt(70, 315000), 50);
  assert.strictEqual(superAt(20, 13750), 50); // under 25 uses the age 25 target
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
