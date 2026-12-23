'use strict';

// test/recurring-month.test.js — shared/recurring.mjs monthOccurrences +
// monthNet (Spending › Recurring month calendar and Net recurring).

const assert = require('assert');

(async () => {
  const r = await import('../shared/recurring.mjs');
  let passed = 0;
  const t = (name, fn) => { fn(); passed++; console.log('  ok', name); };
  const items = [
    { id: 'rent', merchant: 'Rent', averageAmount: 1950, cadence: 'monthly', kind: 'bill', nextEstimate: '2027-01-03' },
    { id: 'pay', merchant: 'Salary', averageAmount: '3650', cadence: 'fortnightly', kind: 'income', nextEstimate: '2026-12-24' },
    { id: 'gym', merchant: 'Gym', averageAmount: 10, cadence: 'weekly', kind: 'subscription', nextEstimate: '2026-12-18' },
    { id: 'ins', merchant: 'Insurance', averageAmount: 600, cadence: 'yearly', kind: 'bill', nextEstimate: '2027-12-05' },
    { id: 'bad', merchant: 'Bad', averageAmount: 5, cadence: 'daily', kind: 'bill', nextEstimate: '2026-12-01' },
  ];

  t('monthOccurrences includes days before the next date', () => {
    const occ = r.monthOccurrences(items, 2026, 11);
    assert.deepStrictEqual(occ.map((o) => `${o.date} ${o.id}`), [
      '2026-12-03 rent', '2026-12-04 gym', '2026-12-05 ins', '2026-12-10 pay', '2026-12-11 gym',
      '2026-12-18 gym', '2026-12-24 pay', '2026-12-25 gym',
    ]);
  });

  t('monthOccurrences keeps the 31st anchor and handles short months', () => {
    const occ = r.monthOccurrences([{ id: 'x', averageAmount: 1, cadence: 'monthly', kind: 'bill', nextEstimate: '2027-03-31' }], 2027, 1);
    assert.deepStrictEqual(occ.map((o) => o.date), ['2027-02-28']);
  });

  t('monthNet splits so far and expected; a payment due today is still to come', () => {
    const occ = r.monthOccurrences(items, 2026, 11);
    const n = r.monthNet(occ, '2026-12-10');
    assert.deepStrictEqual(n.income, { soFar: 0, expected: 7300 });
    assert.strictEqual(r.monthNet(occ, '2026-12-11').income.soFar, 3650);
    assert.deepStrictEqual(n.expenses, { soFar: 2560, expected: 2590 });
    assert.strictEqual(n.net, 4710);
  });

  t('an item that starts later has nothing before its start', () => {
    const item = { id: 'x', averageAmount: 5, cadence: 'weekly', kind: 'bill', nextEstimate: '2026-12-16', startDate: '2026-12-16' };
    assert.deepStrictEqual(r.monthOccurrences([item], 2026, 11).map((o) => o.date), ['2026-12-16', '2026-12-23', '2026-12-30']);
    assert.deepStrictEqual(r.monthOccurrences([item], 2026, 10), []);
  });

  t('changing only the amount keeps the payments already made this month', () => {
    const row = { id: 1, name: 'Bill', amount: 100, frequency: 'monthly', kind: 'bill', next_date: '2026-10-15', status: 'active' };
    const today = new Date(2026, 11, 23);
    const { item } = r.validateRecurringInput({ amount: 120 }, { partial: true });
    assert.deepStrictEqual(item, { amount: 120 }, 'an update without a date leaves the saved one alone');
    const edited = r.manualToRecurring({ ...row, ...item }, today);
    assert.deepStrictEqual([edited.nextEstimate, edited.savedDate], ['2027-01-15', '2026-10-15']);
    assert.deepStrictEqual(r.monthNet(r.monthOccurrences([edited], 2026, 11), '2026-12-23').expenses, { soFar: 120, expected: 120 });
  });

  t('a bill due on the 31st goes back to the 31st after February', () => {
    const item = { id: 'x', averageAmount: 5, cadence: 'monthly', kind: 'bill', nextEstimate: '2027-02-28', anchorDay: 31 };
    assert.deepStrictEqual(r.monthOccurrences([item], 2027, 2).map((o) => o.date), ['2027-03-31']);
  });

  console.log(`recurring-month: ${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
