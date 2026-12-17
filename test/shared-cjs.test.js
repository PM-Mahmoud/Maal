'use strict';
// The server requires CommonJS copies of shared ESM modules (Render runs
// Node 20.11, which cannot require() an ES module). These tests fail when a
// copy is stale or when server code requires a .mjs file directly.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build, toCommonJs, outputFor, MODULES } = require('../scripts/build-shared-cjs');

const ROOT = path.join(__dirname, '..');

test('generated CommonJS copies are up to date', () => {
  assert.deepEqual(build({ check: true }), []);
});

test('each copy exports the same functions with the same results as the ES module', async () => {
  const { getConstants } = require('../lib/au-constants');
  const set = getConstants('2026-11-30');
  for (const file of MODULES) {
    const esm = await import(path.join(ROOT, file));
    const cjs = require(path.join(ROOT, outputFor(file)));
    assert.deepEqual(Object.keys(cjs).sort(), Object.keys(esm).sort());
  }
  const esm = await import(path.join(ROOT, 'shared/private-health.mjs'));
  const cjs = require('../shared/private-health.cjs');
  for (const input of [
    { income: 130000 },
    { income: 100000, partnerIncome: 120000, family: true, dependentChildren: 3 },
    { income: 400000, hasHospitalCover: true },
  ]) {
    assert.deepEqual(cjs.computeMls(input, set), esm.computeMls(input, set));
  }
  assert.equal(cjs.lhcLoadingRate(45, set), esm.lhcLoadingRate(45, set));
});

test('the converter refuses modules it cannot copy faithfully', () => {
  assert.throws(() => toCommonJs("import x from './x.mjs';\nexport function f() {}\n", 'a.mjs'), /imports/);
  assert.throws(() => toCommonJs('export default 1;\n', 'b.mjs'), /only/);
  assert.throws(() => toCommonJs('const a = 1;\nexport { a };\n', 'c.mjs'), /only/);
});

test('server code never require()s an ES module', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.js') && /require\(\s*['"][^'"]+\.mjs['"]\s*\)/.test(fs.readFileSync(p, 'utf8'))) {
        offenders.push(path.relative(ROOT, p));
      }
    }
  };
  for (const dir of ['lib', 'services', 'routes', 'db', 'scripts']) walk(path.join(ROOT, dir));
  for (const f of ['server.js']) {
    if (/require\(\s*['"][^'"]+\.mjs['"]\s*\)/.test(fs.readFileSync(path.join(ROOT, f), 'utf8'))) offenders.push(f);
  }
  assert.deepEqual(offenders, []);
});
