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

  t('a bill read from real payments is paid only once its payment arrives', () => {
    const loan = { id: 'loan', merchant_key: 'loan', merchant: 'Home loan', averageAmount: 4187.21, cadence: 'monthly', kind: 'bill', lastDate: '2026-12-02', nextEstimate: '2027-01-02', anchorDay: 2 };
    const january = (item) => r.monthOccurrences([item], 2027, 0);
    const soFar = (item) => r.monthNet(january(item), '2027-01-03').expenses.soFar;
    assert.strictEqual(january(loan)[0].unseen, true);
    assert.strictEqual(r.hasHappened(january(loan)[0], '2027-01-03'), false);
    assert.strictEqual(soFar(loan), 0);
    assert.strictEqual(soFar({ ...loan, lastDate: '2027-01-02', nextEstimate: '2027-02-02' }), 4187.21);
    assert.strictEqual(r.hasHappened(r.monthOccurrences([loan], 2026, 11)[0], '2027-01-03'), true, 'December was paid');
    // Editing the amount doesn't make the payment arrive; a typed-in bill has none to check.
    const row = { id: 1, name: 'Home loan', amount: 4200, frequency: 'monthly', kind: 'bill', next_date: '2027-01-02', status: 'active' };
    const today = new Date(2027, 0, 3);
    assert.strictEqual(soFar(r.mergeRecurring([loan], [{ ...row, source_key: 'loan' }], today)[0]), 0);
    assert.strictEqual(soFar(r.mergeRecurring([], [row], today)[0]), 4200);
    // A day the member chose is matched to the nearest payment, before or after it.
    const edited = (lastDate, nextEstimate) => r.mergeRecurring([{ ...loan, lastDate, nextEstimate }], [{ ...row, source_key: 'loan', next_date: '2027-01-05' }], new Date(2027, 1, 6))[0];
    const late = edited('2027-01-06', '2027-02-06');
    assert.strictEqual(r.monthNet(r.monthOccurrences([late], 2027, 0), '2027-02-06').expenses.soFar, 4200, '5 January was paid on the 6th');
    assert.strictEqual(r.monthNet(r.monthOccurrences([late], 2027, 1), '2027-02-06').expenses.soFar, 0, '5 February has not been paid');
  });

  t('a bill due on the 31st goes back to the 31st after February', () => {
    const item = { id: 'x', averageAmount: 5, cadence: 'monthly', kind: 'bill', nextEstimate: '2027-02-28', anchorDay: 31 };
    assert.deepStrictEqual(r.monthOccurrences([item], 2027, 2).map((o) => o.date), ['2027-03-31']);
  });

  t('income still to come is totalled, not given the first amount', () => {
    const inc = (date, amount, kind = 'income') => ({ date, amount, kind });
    // Payments scheduled at the bank: the ones the month doesn't already count.
    const pay = (extra) => ({ name: 'Transfer', amount: 20000, currency: 'AUD', next_date: '2027-01-11', final_date: null, frequency: 'once', skip_next: false, ...extra });
    const items = [{ merchant: 'Ray White', averageAmount: 500, cadence: 'monthly', kind: 'bill' }, { merchant: 'Pay', averageAmount: 20000, cadence: 'monthly', kind: 'income' }];
    const left = (extra, month = 0, year = 2027) => r.uncountedScheduled([pay(extra)], items, year, month, '2026-12-25').map((p) => [p.date, p.amount]);
    assert.deepEqual(left({}), [['2027-01-11', 20000]]);
    assert.deepEqual(left({}, 1), []);
    assert.deepEqual(left({ frequency: 'monthly' }, 1), [['2027-02-11', 20000]], 'income of the same size is not this payment');
    assert.deepEqual(left({ frequency: 'monthly', final_date: '2027-01-31' }, 1), []);
    assert.deepEqual(left({ frequency: 'monthly', skip_next: true }), []);
    assert.deepEqual(left({ frequency: 'monthly', amount: 500 }), [], 'same amount, as often');
    assert.deepEqual(left({ frequency: 'monthly', name: 'RAY WHITE', amount: 520 }), [], 'same name, as often');
    assert.equal(left({ frequency: 'weekly', name: 'RAY WHITE' }).length, 3, 'the same name, but far more often');
    const two = [pay({ frequency: 'monthly', amount: 500, name: 'A' }), pay({ frequency: 'monthly', amount: 500, name: 'Ray White' })];
    assert.deepEqual(r.uncountedScheduled(two, items, 2027, 0, '2026-12-25'), [{ date: '2027-01-11', amount: 500 }], 'one item stands for one payment');
    assert.deepEqual(left({ frequency: 'quarterly' }), [['2027-01-11', 20000]]);
    assert.deepEqual(left({ next_date: '2026-12-24' }, 11, 2026), [], 'already gone');
    for (const extra of [{ amount: null }, { currency: 'USD' }, { next_date: null }]) assert.deepEqual(left(extra), []);
    const say = (rows) => r.incomeToCome(rows, '2026-12-25', (n) => `$${n.toFixed(2)}`, (d) => d.slice(8));
    assert.equal(say([inc('2026-12-24', 351.13), inc('2026-12-27', 154.25, 'bill'), inc('2026-12-28', 841.35), inc('2026-12-28', 54.81), inc('2026-12-29', 442.69), inc('2026-12-31', 351.13)]),
      '4 income payments totalling $1689.98 are due from 28 to 31');
    assert.equal(say([inc('2026-12-28', 10), inc('2026-12-28', 20)]), '2 income payments totalling $30.00 are due on 28');
    assert.equal(say([inc('2026-12-28', 10)]), 'one income payment of $10.00 is due on 28');
    assert.equal(say([inc('2026-12-24', 10)]), null);
  });

  console.log(`recurring-month: ${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
