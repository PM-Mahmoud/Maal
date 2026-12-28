'use strict';
// Deterministic tests for lib/quick-score.js — the free /score calculator maths
// that we email to people. Also checks the server formula still matches the
// client calculator in views/score.ejs, so the emailed score equals the one
// shown on screen.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { computeQuickScore, readAnswer, readAnswers, sanitiseInputs, scoreBand, superTargetForAge, ASFA_ON_TRACK, ASFA_ON_TRACK_SOURCE } = require('../lib/quick-score');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

console.log('\nquick score (free /score calculator)');

const DEFAULTS = { age: 35, income: 95000, assets: 250000, debts: 80000, superBalance: 90000 };

test('default answers: worked example', () => {
  // Net worth 250k + 90k super − 80k = 260k. The 80k is covered by assets, so it
  // is treated as a home loan: $6,185 a year = 6.5% of income → about 97 with no
  // other debt. Super is on track for more than ASFA's $630k by 67 → 100.
  // Wealth: 260k against a median of about $153k for 35 → 80.
  // (97 × 20 + 100 × 20 + 80 × 15) / 55 = 93
  const r = computeQuickScore(DEFAULTS);
  assert.strictEqual(r.total, 93);
  assert.strictEqual(r.band, 'Excellent');
  assert.strictEqual(r.estimate, true);
  assert.strictEqual(r.measured, 3);
  assert.strictEqual(r.netWorth, 260000);
  assert.deepStrictEqual(r.pillars.map((p) => p.score), [null, 97, 100, 80, null]);
  assert.deepStrictEqual(r.pillars.map((p) => p.weight), [30, 20, 20, 15, 15]);
  assert.strictEqual(r.nextSteps.length, 3);
});

test('HECS-HELP comes off net worth and adds its yearly repayment', () => {
  const r = computeQuickScore({ ...DEFAULTS, hecs: '200000' });
  assert.strictEqual(r.netWorth, 60000);
  // ($6,185 home loan + $3,671 HECS-HELP) / $95,000 = 10.4% → 89.6, halved with 100
  assert.strictEqual(r.pillars[1].score, 95);
  assert.ok(r.pillars[3].score < 80);
  // Not answering is the same as having none.
  assert.deepStrictEqual(computeQuickScore({ ...DEFAULTS, hecs: 0 }), computeQuickScore(DEFAULTS));
});

test('answers are read as typed, and anything unclear is asked again', () => {
  const value = (raw, key = 'income') => readAnswer(key, raw).value;
  for (const raw of ['90000', '90,000', '$90,000', ' $ 90 000 ', '90k', '90K', '$90k', '0.09m', 90000]) assert.strictEqual(value(raw), 90000, String(raw));
  assert.strictEqual(value('1.2m'), 1200000);
  assert.strictEqual(value('90000.50'), 90000.5);
  assert.strictEqual(value('0'), 0);
  for (const raw of ['', '  ', null, undefined, '-5000', '$-5000', '\u22125000', 'abc', '90kk', '1.2.3', '9e9', '2000m', NaN, [90000], {}, true, '1' + ' '.repeat(50000) + 'x']) {
    assert.ok(readAnswer('income', raw).error, String(raw));
    assert.strictEqual(value(raw), undefined, String(raw));
  }
  for (const age of ['16', 35, '100']) assert.strictEqual(value(age, 'age'), Number(age));
  for (const age of ['', '15', '101', '-35', '35.5', '35k', 'old']) assert.ok(readAnswer('age', age).error, age);
});

test('a score needs every answer, except HECS-HELP', () => {
  assert.deepStrictEqual(Object.keys(readAnswers({}).errors), ['age', 'income', 'assets', 'debts', 'superBalance']);
  assert.deepStrictEqual(readAnswers(DEFAULTS), { inputs: { ...DEFAULTS, hecs: 0 }, errors: {} });
  assert.deepStrictEqual(Object.keys(readAnswers({ ...DEFAULTS, hecs: '-1' }).errors), ['hecs']);
});

test('liquidity and protection are left out, not guessed', () => {
  const r = computeQuickScore(DEFAULTS);
  assert.deepStrictEqual(r.pillars.filter((p) => !p.included).map((p) => p.key), ['savings', 'protection']);
});

test('the free score uses the same formula as the app', () => {
  const F = require('../lib/score-formula');
  assert.deepStrictEqual(computeQuickScore(DEFAULTS).pillars.map((p) => p.label), F.PART_KEYS.map((k) => F.LABELS[k]));
  const parts = F.scoreParts({ age: 35, income: 95000, working: true, superBalance: 90000 });
  assert.strictEqual(computeQuickScore(DEFAULTS).pillars[2].score, Math.round(parts.super.score));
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

test('pillars stay between 0 and 100 at both extremes', () => {
  const inRange = (r) => r.pillars.filter((p) => p.included).forEach((p) => assert.ok(p.score >= 0 && p.score <= 100, p.key));
  inRange(computeQuickScore({ age: 30, income: 100000, assets: 5e6, debts: 0, superBalance: 1e6 }));
  const broke = computeQuickScore({ age: 40, income: 60000, assets: 10000, debts: 90000, superBalance: 0 });
  inRange(broke);
  assert.ok(broke.netWorth < 0);
  assert.ok(broke.total < 35);
});

test('garbage input is sanitised, never NaN', () => {
  const s = sanitiseInputs({ age: 'abc', income: -5, assets: 'NaN', debts: Infinity, superBalance: '1e20' });
  assert.deepStrictEqual(s, { age: 35, income: 0, assets: 0, debts: 0, hecs: 0, superBalance: 1e9 });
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
  const formula = fs.readFileSync(path.join(__dirname, '..', 'lib', 'score-formula.js'), 'utf8');
  const win = {};
  vm.runInNewContext(formula, { self: win });
  vm.runInNewContext(src, { self: win });
  assert.ok(win.HMQuickScore, 'quick-score.js must set self.HMQuickScore without module/require');
  const c = { age: 52, income: 180000, assets: 1400000, debts: 400000, superBalance: 610000 };
  assert.strictEqual(win.HMQuickScore.computeQuickScore(c).total, computeQuickScore(c).total);
  const page = fs.readFileSync(path.join(__dirname, '..', 'views', 'score.ejs'), 'utf8');
  const at = ['/score/score-formula.js', '/score/quick-score.js'].map((f) => page.indexOf(f));
  assert.ok(at[0] > 0 && at[1] > at[0], 'views/score.ejs must load the formula, then quick-score.js');
  assert.ok(!/function computeScore\(/.test(page), 'views/score.ejs must not carry its own copy of the formula');
});

test('label and sentence parts rebuild the emailed sentences', () => {
  const r = computeQuickScore(DEFAULTS);
  assert.deepStrictEqual(r.helpingParts.map((x) => x.label + x.text), r.helping);
  assert.deepStrictEqual(r.holdingBackParts.map((x) => x.label + x.text), r.holdingBack);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
