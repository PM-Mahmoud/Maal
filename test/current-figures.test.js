'use strict';
// Tax and super figures come from the reviewed constants, so none of them can
// go stale in the code or in the wording members read.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { getConstants, computeHecsRepayment } = require('../lib/au-constants');
const engine = require('../lib/score-engine');
const { superProjection } = require('../lib/calc');
const { ASFA_STANDARD } = require('../lib/guides');

const c = getConstants();

test('older helpers use this year’s super and HECS-HELP figures', () => {
  assert.strictEqual(engine.SG_RATE, c.super.sgRate);
  assert.strictEqual(engine.CONCESSIONAL_CAP, c.super.concessionalCap);
  assert.strictEqual(engine.hecsRepaymentRate(c.hecs.minThreshold), 0);
  assert.strictEqual(Math.round(engine.hecsRepaymentRate(100000) * 100000), computeHecsRepayment(100000, 1e9).annualRepayment);
  const first = superProjection({ currentBalance: 0, salary: 100000, age: 40 }).yearByYear[0];
  assert.strictEqual(first.employerContrib, 100000 * c.super.sgRate);
});

test('the forecast and the public guide quote the same ASFA standard', () => {
  const a = c.forecast.asfaRetirementStandard;
  assert.strictEqual(a.asAt, ASFA_STANDARD.asAt);
  const yearly = ASFA_STANDARD.rows.map(([, amount]) => Number(amount.replace(/[^\d]/g, '')));
  assert.deepStrictEqual(yearly, [a.comfortableSingle, a.comfortableCouple, a.modestSingle, a.modestCouple]);
});

test('no screen dates the super guarantee rate or types it by hand', () => {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(path.join(__dirname, '../client/src')).filter((f) => /\.tsx?$/.test(f));
  const bad = files.filter((f) => /legal minimum is \d|\d% from 1 July/i.test(fs.readFileSync(f, 'utf8')));
  assert.deepStrictEqual(bad, []);
});
