'use strict';
// Simple view: what the navigation keeps and hides, and the three-answer forecast.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const nav = fs.readFileSync(path.join(__dirname, '..', 'client', 'src', 'components', 'maal', 'nav', 'sections.ts'), 'utf8');
const between = (from, to) => nav.slice(nav.indexOf(from), nav.indexOf(to, nav.indexOf(from)));
const rows = (text) => [...text.matchAll(/^\s*\{ (?:key|to): "([^"]+)", label: "([^"]+)"(.*)$/gm)].map((m) => ({ key: m[1], label: m[2], full: /level: "full"/.test(m[3]) }));

test('Simple keeps six sidebar areas, so the More row makes seven at most', () => {
  const items = rows(between('export const SIDEBAR', '\n];'));
  assert.strictEqual(items.length, 15);
  assert.deepStrictEqual(items.filter((i) => !i.full).map((i) => i.label), ['Home', 'Spending', 'Goals', 'Financial health', 'HelloMaal AI', 'Vault']);
});

test('Simple keeps three Spending tabs and puts the other three under More', () => {
  const tabs = rows(between('key: "spending", label: "Spending", to:', '],'));
  assert.deepStrictEqual(tabs.filter((t) => !t.full).map((t) => t.label), ['Overview', 'Transactions', 'Budget']);
  assert.deepStrictEqual(tabs.filter((t) => t.full).map((t) => t.label), ['Recurring', 'Categories', 'Reports']);
});

test('the age typed is the age the forecast starts from', async () => {
  const { ageAt, birthDateFor } = await import('../shared/quick-forecast.mjs');
  for (const asOf of ['2026-12-30', '2026-06-30', '2026-07-01', '2027-01-01', '2028-02-29', '2027-03-31', '2026-08-31']) {
    for (const age of [18, 35, 66, 99]) assert.strictEqual(ageAt(birthDateFor(age, null, asOf), asOf), age, `${age} on ${asOf}`);
  }
  assert.strictEqual(birthDateFor(35, '1991-03-04', '2026-12-30'), '1991-03-04', 'a saved birthday that fits is kept');
  assert.notStrictEqual(birthDateFor(36, '1991-03-04', '2026-12-30'), '1991-03-04');
  assert.strictEqual(ageAt('1991-12-31', '2026-12-30'), 34);
  assert.strictEqual(ageAt(null, '2026-12-30'), null);
});

test('the three answers are checked before a forecast is made', async () => {
  const { quickErrors } = await import('../shared/quick-forecast.mjs');
  assert.deepStrictEqual(quickErrors({ age: 40, retirementAge: 67 }), {});
  assert.ok(quickErrors({ age: 17, retirementAge: 67 }).age);
  assert.ok(quickErrors({ age: 100, retirementAge: 67 }).age);
  assert.ok(quickErrors({ age: 40, retirementAge: 39 }).retirementAge);
  assert.ok(quickErrors({ age: 40, retirementAge: 86 }).retirementAge);
  assert.ok(quickErrors({ age: 70, retirementAge: 67 }).retirementAge);
  assert.deepStrictEqual(quickErrors({ age: null, retirementAge: null }), {});
});

test('spending falls back to the average month, then the typical figure, never to $0', async () => {
  const { quickExpenses } = await import('../shared/quick-forecast.mjs');
  assert.strictEqual(quickExpenses(4000, 3000, 4500), 4000);
  assert.strictEqual(quickExpenses(0, 3000, 4500), 3000);
  assert.strictEqual(quickExpenses(0, null, 4500), 4500);
  assert.strictEqual(quickExpenses('0', NaN, '4500'), 4500);
});

test('the quick forecast settings pass the server\'s own checks', async () => {
  const { birthDateFor, quickExpenses } = await import('../shared/quick-forecast.mjs');
  const lib = require('../lib/forecast-scenario');
  const asOf = '2026-12-30';
  const setup = lib.buildSetup({}, { asOf });
  const { settings, errors } = lib.validateSettings({
    ...setup.defaults, dateOfBirth: birthDateFor(35, null, asOf), annualIncome: 95000, retirementAge: 65,
    monthlyExpenses: quickExpenses(setup.defaults.monthlyExpenses, 0, setup.lifestyle.single.reasonable),
  }, { asOf });
  assert.deepStrictEqual(errors, {});
  assert.strictEqual(settings.annualIncome, 95000);
  assert.strictEqual(settings.retirementAge, 65);
  assert.ok(settings.monthlyExpenses > 0);
});
