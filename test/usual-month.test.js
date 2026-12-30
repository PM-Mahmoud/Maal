'use strict';
// test/usual-month.test.js — shared/usual-month.mjs: this month's spending
// against the average of the last full months. No DB, no network.
const { test } = require('node:test');
const assert = require('node:assert');

const load = () => import('../shared/usual-month.mjs');
const spend = (post_date, amount, extra = {}) => ({ post_date, amount: -amount, category_group: 'Food & Dining', ...extra });
const today = new Date(2026, 11, 20);
const three = [
  spend('2026-09-01', 300), spend('2026-09-25', 300),
  spend('2026-10-10', 600), spend('2026-11-15', 900),
  spend('2026-12-05', 500),
];

test('averages the last three full months, day by day', async () => {
  const u = (await load()).usualMonth(three, today);
  assert.strictEqual(u.months, 3);
  assert.strictEqual(u.cumulative.length, 31);
  assert.strictEqual(u.cumulative[0], 100); // 300 / 3
  assert.strictEqual(u.cumulative[9], 300); // (300 + 600) / 3
  assert.strictEqual(u.toDate, 600); // (300 + 600 + 900) / 3
  assert.strictEqual(u.spent, 500);
  assert.strictEqual(u.difference, -100);
  assert.strictEqual(u.total, 700);
  assert.strictEqual(u.current[19], 500);
  assert.strictEqual(u.current[20], null);
});

test('a shorter month holds its last value', async () => {
  const u = (await load()).usualMonth(three, today);
  assert.strictEqual(u.cumulative[29], 700);
  assert.strictEqual(u.cumulative[30], 700); // September and November have 30 days
});

test('uses the full months there are, and none means no comparison', async () => {
  const { usualMonth } = await load();
  // Records began on 10 October, so only November is a full month.
  const partial = [spend('2026-10-10', 600), spend('2026-11-15', 900), spend('2026-12-05', 500)];
  assert.strictEqual(usualMonth(partial, today).months, 1);
  assert.strictEqual(usualMonth(partial, today).toDate, 900);
  assert.strictEqual(usualMonth([spend('2026-11-15', 900), spend('2026-12-05', 500)], today), null);
  assert.strictEqual(usualMonth([], today), null);
  assert.strictEqual(usualMonth(null, today), null);
});

test('counts spending by the member\'s own rule', async () => {
  const { usualMonth } = await load();
  const rows = [
    ...three,
    spend('2026-10-02', 5000, { category_group: 'Transfers' }),
    spend('2026-10-03', 5000, { relationship_type: 'transfer' }),
    { post_date: '2026-10-04', amount: 5000, category_group: 'Income' },
  ];
  assert.strictEqual(usualMonth(rows, today).toDate, 600);
  assert.strictEqual(usualMonth(rows, today, ['Food & Dining']).toDate, 1666.67); // the unmatched transfer now counts
});

test('a quiet month still counts, and amounts may be strings', async () => {
  const { usualMonth } = await load();
  const u = usualMonth([spend('2026-09-01', 300), { ...spend('2026-11-01', 0), amount: '-300.00' }], today);
  assert.strictEqual(u.months, 3);
  assert.strictEqual(u.toDate, 200);
});

test('works across the new year', async () => {
  const u = (await load()).usualMonth([spend('2026-10-01', 90), spend('2027-01-02', 10)], new Date(2027, 0, 5));
  assert.strictEqual(u.months, 3);
  assert.strictEqual(u.toDate, 30);
  assert.strictEqual(u.difference, -20);
});
