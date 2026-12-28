'use strict';
// test/goal-plan-drag.test.js — moving a goal's finish (shared/goals.mjs):
// monthly amount to date, date to monthly amount, and the slider's range.
const { test } = require('node:test');
const assert = require('node:assert');

const load = () => import('../shared/goals.mjs');
const today = new Date(2026, 11, 14);
const trip = { source_type: 'manual', target_amount: 6000, current_amount: 2400, monthly_amount: 400, target_date: '2027-10-01', created_at: '2026-06-01' };
const ym = (d) => `${d.getFullYear()}-${d.getMonth() + 1}`;

test('a monthly amount gives the month it finishes', async () => {
  const m = await load();
  const p = m.planForMonthly(trip, 400, today); // 3600 to go, 9 months
  assert.strictEqual(p.months, 9);
  assert.strictEqual(ym(p.date), '2027-9');
  assert.strictEqual(ym(p.date), ym(m.projectedDate(trip, today)));
  assert.strictEqual(m.planForMonthly(trip, 0, today), null);
  assert.strictEqual(m.planForMonthly({ ...trip, current_amount: 6000 }, 100, today), null);
});

test('a month gives the monthly amount, and the finish that amount really reaches', async () => {
  const m = await load();
  const p = m.planForMonth(trip, new Date(2027, 5, 1), today); // 6 months: 600
  assert.strictEqual(p.monthly, 600);
  assert.strictEqual(ym(p.date), '2027-6');
  assert.strictEqual(m.planForMonth(trip, '2027-07-01', today).monthly, 520); // 514.29, next $10
  assert.strictEqual(m.planForMonth(trip, new Date(2026, 0, 1), today).monthly, 3600); // the past: next month
  assert.strictEqual(m.planForMonth(trip, null, today), null);
});

test('the slider starts at today\'s plan and stays inside round bounds', async () => {
  const m = await load();
  const b = m.planBounds(trip, today);
  assert.deepStrictEqual(b, { start: 400, min: 30, max: 1200, step: 10 });
  const none = m.planBounds({ ...trip, monthly_amount: null, target_date: null }, today);
  assert.strictEqual(none.start, 150); // two years
  assert.ok(none.min < none.start && none.max > none.start);
  const tiny = m.planBounds({ ...trip, target_amount: 2410 }, today);
  assert.ok(tiny.max >= tiny.start, 'the amount set now is always in range');
});

test('only an active goal with money to go can be moved', async () => {
  const m = await load();
  assert.strictEqual(m.canPlan(trip, today), true);
  assert.strictEqual(m.canPlan({ ...trip, archived: true }, today), false);
  assert.strictEqual(m.canPlan({ ...trip, reached: true }, today), false);
  assert.strictEqual(m.canPlan({ ...trip, source_missing: true }, today), false);
  assert.strictEqual(m.canPlan({ ...trip, source_type: 'super', monthly_amount: null }, today), false);
  assert.strictEqual(m.canPlan({ ...trip, source_type: 'super' }, today), true);
});
