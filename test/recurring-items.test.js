'use strict';

// test/recurring-items.test.js
// Deterministic tests for shared/recurring.mjs — the Spending › Recurring
// page's next-date projection, frequency maths, monthly totals, input
// validation and the manual + detected merge behind
// GET /api/v1/transactions/recurring. No DB, no network; fixed local dates.

const assert = require('assert');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

(async () => {
  const m = await import('../shared/recurring.mjs');
  console.log('\nrecurring-items');
  const today = new Date(2026, 10, 22); // Sun 22 Nov 2026

  await test('parseDay rejects impossible dates and accepts timestamps', () => {
    assert.equal(m.parseDay('2026-02-30'), null);
    assert.equal(m.parseDay('nope'), null);
    assert.equal(m.isoDay(m.parseDay('2026-03-05T10:00:00.000Z')), '2026-03-05');
  });

  await test('monthly steps clamp to month end and keep the anchor day', () => {
    assert.deepStrictEqual(
      m.occurrencesBetween('2026-01-31', 'monthly', '2026-01-01', '2026-05-31'),
      ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'],
    );
    assert.deepStrictEqual(m.occurrencesBetween('2028-02-29', 'yearly', '2028-01-01', '2030-12-31'),
      ['2028-02-29', '2029-02-28', '2030-02-28']);
  });

  await test('weekly and fortnightly step by days across month ends', () => {
    assert.deepStrictEqual(m.occurrencesBetween('2026-11-26', 'weekly', '2026-11-22', '2026-12-12'),
      ['2026-11-26', '2026-12-03', '2026-12-10']);
    assert.deepStrictEqual(m.occurrencesBetween('2026-11-20', 'fortnightly', '2026-11-22', '2026-12-31'),
      ['2026-12-04', '2026-12-18']);
    assert.deepStrictEqual(m.occurrencesBetween('2026-11-20', 'quarterly', '2026-11-01', '2026-12-31'), [], 'unknown cadence → none');
  });

  await test('rollForward moves a stale next date to on/after today', () => {
    assert.equal(m.rollForward('2026-08-15', 'monthly', today), '2026-12-15');
    assert.equal(m.rollForward('2026-11-22', 'monthly', today), '2026-11-22', 'today counts');
    assert.equal(m.rollForward('2027-01-01', 'yearly', today), '2027-01-01', 'future stays');
    assert.equal(m.rollForward('bad', 'monthly', today), null);
  });

  await test('rollForward keeps the original cadence when the schedule is many years old', () => {
    assert.equal(m.rollForward('1920-01-01', 'weekly', today), '2026-11-26');
    assert.equal(m.rollForward('1820-01-01', 'fortnightly', today), '2026-11-28');
    assert.equal(m.rollForward('1500-01-31', 'monthly', today), '2026-11-30');
    assert.equal(m.rollForward('1500-01-31', 'monthly', new Date(2026, 11, 1)), '2026-12-31');
    assert.equal(m.rollForward('1600-02-29', 'yearly', new Date(2027, 2, 1)), '2028-02-29');
  });

  await test('rollForward counts local calendar days and includes today', () => {
    // Run in Australia/Sydney and America/New_York to cover clock changes.
    assert.equal(m.rollForward('2026-09-28', 'weekly', new Date(2026, 9, 5, 18)), '2026-10-05');
    assert.equal(m.rollForward('2026-10-26', 'fortnightly', new Date(2026, 10, 9, 18)), '2026-11-09');
    assert.equal(m.rollForward('2024-01-31', 'monthly', new Date(2024, 1, 29, 18)), '2024-02-29');
    assert.equal(m.rollForward('2024-02-29', 'yearly', new Date(2027, 1, 28, 18)), '2027-02-28');
  });

  await test('monthlyEquivalent and monthlyTotals', () => {
    assert.equal(m.monthlyEquivalent(100, 'weekly'), 433.33);
    assert.equal(m.monthlyEquivalent(-100, 'fortnightly'), 216.67);
    assert.equal(m.monthlyEquivalent('1200', 'yearly'), 100);
    assert.equal(m.monthlyEquivalent(50, 'daily'), 0);
    const t = m.monthlyTotals([
      { kind: 'bill', averageAmount: 1950, cadence: 'monthly' },
      { kind: 'subscription', averageAmount: 18.99, cadence: 'monthly' },
      { kind: 'subscription', amount: '120', cadence: 'yearly' },
      { kind: 'income', averageAmount: 2000, cadence: 'fortnightly' },
    ]);
    assert.deepStrictEqual(t, { bills: 1950, subscriptions: 28.99, income: 4333.33, outgoing: 1978.99, net: 2354.34 });
  });

  await test('fortnightWindow / offsetForDay', () => {
    const w = m.fortnightWindow(today, 0);
    assert.equal(w.length, 14);
    assert.equal(m.isoDay(w[0]), '2026-11-22');
    assert.equal(m.isoDay(m.fortnightWindow(today, 1)[0]), '2026-12-06');
    assert.equal(m.isoDay(m.fortnightWindow(new Date(2026, 10, 25), -1)[0]), '2026-11-08');
    assert.equal(m.offsetForDay('2026-12-05', today), 0);
    assert.equal(m.offsetForDay('2026-12-06', today), 1);
    assert.equal(m.offsetForDay('2026-11-21', today), -1);
  });

  await test('projectItems + summarise over a window', () => {
    const items = [
      { id: 'a', kind: 'bill', merchant: 'AGL', averageAmount: 132.55, cadence: 'monthly', nextEstimate: '2026-11-25' },
      { id: 'b', kind: 'subscription', merchant: 'Netflix', averageAmount: 18.99, cadence: 'monthly', nextEstimate: '2026-11-25' },
      { id: 'c', kind: 'income', merchant: 'Pay', averageAmount: 2000, cadence: 'fortnightly', nextEstimate: '2026-11-19' },
    ];
    const occ = m.projectItems(items, '2026-11-22', '2026-12-05');
    assert.deepStrictEqual(occ.map((o) => `${o.date} ${o.merchant}`), ['2026-11-25 AGL', '2026-11-25 Netflix', '2026-12-03 Pay']);
    const s = m.summarise(occ);
    assert.deepStrictEqual(s, { bills: { count: 1, total: 132.55 }, subscriptions: { count: 1, total: 18.99 }, income: { count: 1, total: 2000 }, outgoing: 151.54 });
    assert.equal(m.nextOccurrence(items, today).date, '2026-11-25');
    assert.equal(m.nextOccurrence([], today), null);
  });

  await test('validateRecurringInput normalises and rejects bad input', () => {
    const ok = m.validateRecurringInput({ name: '  Rent   Ray White ', amount: '$1,950.005', frequency: 'monthly', kind: 'bill', next_date: '2026-12-01' });
    assert.deepStrictEqual(ok.item, { name: 'Rent Ray White', amount: 1950.01, frequency: 'monthly', kind: 'bill', next_date: '2026-12-01' });
    assert.ok(m.validateRecurringInput({ name: '', amount: 5, frequency: 'monthly', kind: 'bill', next_date: '2026-12-01' }).error);
    assert.ok(m.validateRecurringInput({ name: 'X', amount: 0, frequency: 'monthly', kind: 'bill', next_date: '2026-12-01' }).error);
    assert.ok(m.validateRecurringInput({ name: 'X', amount: -5, frequency: 'monthly', kind: 'bill', next_date: '2026-12-01' }).error);
    assert.ok(m.validateRecurringInput({ name: 'X', amount: 5, frequency: 'daily', kind: 'bill', next_date: '2026-12-01' }).error);
    assert.ok(m.validateRecurringInput({ name: 'X', amount: 5, frequency: 'monthly', kind: 'gift', next_date: '2026-12-01' }).error);
    assert.ok(m.validateRecurringInput({ name: 'X', amount: 5, frequency: 'monthly', kind: 'bill', next_date: '2026-13-01' }).error);
    assert.deepStrictEqual(m.validateRecurringInput({ amount: 20 }, { partial: true }).item, { amount: 20 });
    assert.ok(m.validateRecurringInput({}, { partial: true }).error);
  });

  await test('mergeRecurring: manual added, edits replace, dismiss hides, confirm flags', () => {
    const detected = [
      { kind: 'bill', merchant: 'Agl Energy', merchant_key: 'agl energy', averageAmount: 190, cadence: 'monthly', nextEstimate: '2026-12-05', confidence: 0.9 },
      { kind: 'subscription', merchant: 'Netflix', merchant_key: 'netflix', averageAmount: 18.99, cadence: 'monthly', nextEstimate: '2026-11-28', confidence: 0.95 },
      { kind: 'subscription', merchant: 'Spotify', merchant_key: 'spotify', averageAmount: 13.99, cadence: 'monthly', nextEstimate: '2026-11-30', confidence: 0.95 },
    ];
    const rows = [
      { id: 7, name: 'Gym', amount: '21.95', frequency: 'fortnightly', kind: 'bill', next_date: '2026-11-01', status: 'active', source_key: null },
      { id: 8, name: 'AGL (fixed plan)', amount: '175.00', frequency: 'monthly', kind: 'bill', next_date: new Date(2026, 11, 7), status: 'active', source_key: 'agl energy' },
      { id: 9, name: null, amount: null, frequency: null, kind: null, next_date: null, status: 'dismissed', source_key: 'spotify' },
      { id: 10, name: null, amount: null, frequency: null, kind: null, next_date: null, status: 'confirmed', source_key: 'netflix' },
    ];
    const out = m.mergeRecurring(detected, rows, today);
    assert.deepStrictEqual(out.map((o) => `${o.source}:${o.merchant}`), ['detected:Netflix', 'manual:Gym', 'manual:AGL (fixed plan)']);
    const gym = out[1];
    assert.equal(gym.id, 'manual:7');
    assert.equal(gym.averageAmount, 21.95);
    assert.equal(gym.nextEstimate, '2026-11-29', 'stale manual date rolls forward by fortnights');
    assert.equal(out[0].confirmed, true);
    assert.equal(out[0].id, 'detected:netflix');
    assert.equal(out[0].confidence, 0.95, 'detected fields preserved (backward compatible)');
    assert.equal(out[2].nextEstimate, '2026-12-07');
    assert.deepStrictEqual(m.mergeRecurring(detected, [], today).map((o) => o.source), ['detected', 'detected', 'detected']);
  });

  await test('mergeRecurring sorts by projected date and then name without changing detected estimates', () => {
    const detected = [
      { merchant: 'Zebra', cadence: 'weekly', nextEstimate: '1920-01-01' },
      { merchant: 'Unknown', cadence: 'weekly', nextEstimate: null },
      { merchant: 'Monday', cadence: 'monthly', nextEstimate: '2026-11-23' },
    ];
    const rows = [
      { id: 1, status: 'active', name: 'Alpha', amount: '20', kind: 'bill', frequency: 'weekly', next_date: '1920-01-01' },
    ];
    const out = m.mergeRecurring(detected, rows, today);
    assert.deepStrictEqual(out.map((item) => [item.merchant, item.nextEstimate]), [
      ['Monday', '2026-11-23'], ['Alpha', '2026-11-26'], ['Zebra', '1920-01-01'], ['Unknown', null],
    ]);
  });

  await test('validateCancelInput: needs key and name, defaults the day, rejects far-future days', () => {
    assert.equal(m.validateCancelInput({ name: 'Netflix' }, today).error, 'Missing recurring item.');
    assert.equal(m.validateCancelInput({ key: 'netflix' }, today).error, 'Missing recurring item.');
    const ok = m.validateCancelInput({ key: ' netflix ', name: '  Netflix  Premium ', amount: '18.994', kind: 'subscription', cadence: 'monthly' }, today);
    assert.deepStrictEqual(ok.item, { key: 'netflix', name: 'Netflix Premium', amount: 18.99, kind: 'subscription', cadence: 'monthly', cancelled_on: '2026-11-22' });
    assert.equal(m.validateCancelInput({ key: 'k', name: 'n', cancelled_on: '2026-11-23' }, today).item.cancelled_on, '2026-11-23', 'one day ahead allowed (time zones)');
    assert.equal(m.validateCancelInput({ key: 'k', name: 'n', cancelled_on: '2026-11-24' }, today).error, 'Choose the day you cancelled it.');
    assert.equal(m.validateCancelInput({ key: 'k', name: 'n', cancelled_on: '2026-02-30' }, today).error, 'Choose the day you cancelled it.');
    assert.equal(m.validateCancelInput({ key: 'k', name: 'n', cancelled_on: { x: 1 } }, today).error, 'Choose the day you cancelled it.');
    const odd = m.validateCancelInput({ key: 'k', name: 'n', amount: -5, kind: 'loan', cadence: 'daily' }, today).item;
    assert.deepStrictEqual([odd.amount, odd.kind, odd.cadence], [null, null, null]);
  });

  await test('cancelKey: merchant key first, else the item id', () => {
    assert.equal(m.cancelKey({ id: 'detected:netflix', merchant_key: 'netflix' }), 'netflix');
    assert.equal(m.cancelKey({ id: 'manual:7', merchant_key: null }), 'manual:7');
    assert.equal(m.cancelKey({}), null);
  });

  await test('applyCancellations: cancelled items stop counting; a charge after the cancel day comes back', () => {
    const detected = [
      { kind: 'subscription', merchant: 'Netflix', merchant_key: 'netflix', averageAmount: 18.99, cadence: 'monthly', lastDate: '2026-11-05', nextEstimate: '2026-12-05' },
      { kind: 'subscription', merchant: 'Stan', merchant_key: 'stan', averageAmount: 12, cadence: 'monthly', lastDate: '2026-11-20', nextEstimate: '2026-12-20' },
      { kind: 'bill', merchant: 'Agl Energy', merchant_key: 'agl energy', averageAmount: 190, cadence: 'monthly', lastDate: '2026-11-10', nextEstimate: '2026-12-10' },
    ];
    const rows = [{ id: 7, name: 'Gym', amount: '21.95', frequency: 'fortnightly', kind: 'bill', next_date: '2026-11-29', status: 'active', source_key: null }];
    const merged = m.mergeRecurring(detected, rows, today);
    const cancels = [
      { key: 'netflix', name: 'Netflix', amount: '18.99', kind: 'subscription', cadence: 'monthly', cancelled_on: '2026-11-06' },
      { key: 'stan', name: 'Stan', amount: '12.00', kind: 'subscription', cadence: 'monthly', cancelled_on: '2026-11-12' },
      { key: 'manual:7', name: 'Gym', amount: '21.95', kind: 'bill', cadence: 'fortnightly', cancelled_on: '2026-11-20' },
      { key: 'kayo', name: 'Kayo', amount: '25.00', kind: 'subscription', cadence: 'monthly', cancelled_on: '2026-10-01' },
    ];
    const { active, cancelled } = m.applyCancellations(merged, cancels, detected);
    assert.deepStrictEqual(active.map((i) => i.merchant), ['Agl Energy', 'Stan'], 'Netflix and Gym leave the upcoming list; Stan charged again on 20 Nov');
    const stan = active.find((i) => i.merchant === 'Stan');
    assert.equal(stan.cancelledOn, '2026-11-12');
    assert.equal(stan.cameBackOn, '2026-11-20');
    assert.equal(active[0].cameBackOn, undefined);
    assert.deepStrictEqual(cancelled.map((c) => [c.key, c.merchant, c.cancelledOn, c.averageAmount]), [
      ['manual:7', 'Gym', '2026-11-20', 21.95],
      ['netflix', 'Netflix', '2026-11-06', 18.99],
      ['kayo', 'Kayo', '2026-10-01', 25],
    ], 'newest cancel first; a merchant the detector dropped is still listed from the stored row');
    // Monthly totals no longer include the cancelled Netflix or Gym.
    assert.equal(m.monthlyTotals(active).outgoing, 202);
  });

  await test('applyCancellations: a charge on the cancel day itself is not a comeback; Date cancel days work', () => {
    const detected = [{ merchant: 'Netflix', merchant_key: 'netflix', averageAmount: 18.99, cadence: 'monthly', lastDate: '2026-11-06', nextEstimate: '2026-12-06' }];
    const merged = m.mergeRecurring(detected, [], today);
    const same = m.applyCancellations(merged, [{ key: 'netflix', name: 'Netflix', cancelled_on: '2026-11-06' }], detected);
    assert.equal(same.active.length, 0);
    assert.equal(same.cancelled[0].lastDate, '2026-11-06');
    const asDate = m.applyCancellations(merged, [{ key: 'netflix', name: 'Netflix', cancelled_on: new Date(2026, 10, 1) }], detected);
    assert.equal(asDate.active[0].cameBackOn, '2026-11-06');
    assert.deepStrictEqual(m.applyCancellations(merged, [], detected), { active: merged, cancelled: [] });
    assert.deepStrictEqual(m.applyCancellations(merged, [{ key: 'netflix', name: 'Netflix', cancelled_on: 'bad' }], detected).active, merged, 'a row with no valid day is ignored');
  });

  await test('applyCancellations: an edited detected item still matches its merchant charges', () => {
    const detected = [{ merchant: 'Agl Energy', merchant_key: 'agl energy', averageAmount: 190, cadence: 'monthly', lastDate: '2026-11-15', nextEstimate: '2026-12-15' }];
    const rows = [{ id: 8, name: 'AGL (fixed plan)', amount: '175.00', frequency: 'monthly', kind: 'bill', next_date: '2026-12-07', status: 'active', source_key: 'agl energy' }];
    const merged = m.mergeRecurring(detected, rows, today);
    assert.equal(merged[0].source, 'manual');
    const out = m.applyCancellations(merged, [{ key: 'agl energy', name: 'AGL (fixed plan)', cancelled_on: '2026-11-10' }], detected);
    assert.equal(out.active[0].cameBackOn, '2026-11-15');
  });

  await test('suggestKind / suggestNextDate for a picked transaction', () => {
    assert.equal(m.suggestKind({ amount: 5 }), 'income');
    assert.equal(m.suggestKind({ amount: -18.99, description: 'NETFLIX.COM' }), 'subscription');
    assert.equal(m.suggestKind({ amount: -18.99, category_group: 'Recurring & Subscriptions' }), 'subscription');
    assert.equal(m.suggestKind({ amount: -132, description: 'AGL ENERGY' }), 'bill');
    assert.equal(m.suggestNextDate('2026-11-19', 'monthly', today), '2026-12-19');
    assert.equal(m.suggestNextDate('2026-08-19', 'monthly', today), '2026-12-19');
    assert.equal(m.suggestNextDate('2026-11-20', 'weekly', today), '2026-11-27');
  });

  await test('creditCardPayments groups recent card repayments, newest first', () => {
    const rows = m.creditCardPayments([
      { post_date: '2026-11-10', amount: '-620', description: 'Card payment CommBank', institution: 'CommBank', category_group: 'Credit Card Payments' },
      { post_date: '2026-10-10', amount: '-540', description: 'Card payment CommBank', institution: 'CommBank', category_group: 'Credit Card Payments' },
      { post_date: '2026-11-02', amount: -80, description: 'AMEX PAYMENT', category_group: 'Credit Card Payments' },
      { post_date: '2026-03-02', amount: -99, description: 'OLD CARD', category_group: 'Credit Card Payments' },
      { post_date: '2026-11-12', amount: -50, description: 'Woolworths', category_group: 'Food & Dining' },
    ], today);
    assert.deepStrictEqual(rows.map((r) => [r.name, r.lastAmount, r.lastDate, r.count]), [
      ['Card payment CommBank', 620, '2026-11-10', 2],
      ['AMEX PAYMENT', 80, '2026-11-02', 1],
    ]);
    assert.deepStrictEqual(m.creditCardPayments([], today), []);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
