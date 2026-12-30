'use strict';
const assert = require('assert');
const { detectRecurringTransactions } = require('../services/transaction-rules');
const recurring = detectRecurringTransactions([
  { id: 1, description: 'ACME PAYROLL', amount: 5000, post_date: '2026-05-01' },
  { id: 2, description: 'ACME PAYROLL', amount: 5100, post_date: '2026-06-01' },
  { id: 3, description: 'ACME PAYROLL', amount: 5050, post_date: '2026-07-01' },
  { id: 4, description: 'AGL ENERGY', amount: -180, post_date: '2026-05-05' },
  { id: 5, description: 'AGL ENERGY', amount: -205, post_date: '2026-06-05' },
  { id: 6, description: 'AGL ENERGY', amount: -195, post_date: '2026-07-05' },
  { id: 7, description: 'NETFLIX', amount: -18.99, post_date: '2026-05-10', category_group: 'Recurring & Subscriptions' },
  { id: 8, description: 'NETFLIX', amount: -18.99, post_date: '2026-06-10', category_group: 'Recurring & Subscriptions' },
  { id: 9, description: 'NETFLIX', amount: -18.99, post_date: '2026-07-10', category_group: 'Recurring & Subscriptions' },
], { now: '2026-08-06' });
assert.deepStrictEqual(recurring.map((item) => item.kind).sort(), ['bill', 'income', 'subscription']);
assert.equal(recurring.find((item) => item.kind === 'bill').averageAmount, 193.33);
assert.equal(recurring.find((item) => item.kind === 'income').nextEstimate, '2026-08-01', 'monthly bills keep their day of the month');
const monthly = (days, now) => detectRecurringTransactions(days.map((post_date) => ({ description: 'RENT CO', amount: -1950, post_date })), { now })[0];
assert.deepStrictEqual((({ nextEstimate, anchorDay }) => ({ nextEstimate, anchorDay }))(monthly(['2026-12-31', '2027-01-31', '2027-02-28'], '2027-03-05')),
  { nextEstimate: '2027-03-31', anchorDay: 31 });
assert.equal(monthly([new Date(2026, 9, 1), new Date(2026, 10, 1), new Date(2026, 11, 1)], '2026-12-10').nextEstimate, '2027-01-01', 'Date objects from the database');
assert.ok(monthly(['2026-10-05', '2026-11-05', '2026-12-05'], '2026-12-04T14:00:00Z'), 'a payment dated today in Australia is not in the future');
assert.equal(detectRecurringTransactions([
  { description: 'RANDOM', amount: -10, post_date: '2026-01-01' },
  { description: 'RANDOM', amount: -100, post_date: '2026-02-01' },
  { description: 'RANDOM', amount: -20, post_date: '2026-03-01' },
], { now: '2026-03-15' }).length, 0, 'highly variable amounts are not recurring obligations');
assert.equal(detectRecurringTransactions([
  { description: 'IRREGULAR', amount: -20, post_date: '2026-01-01' },
  { description: 'IRREGULAR', amount: -20, post_date: '2026-01-02' },
  { description: 'IRREGULAR', amount: -20, post_date: '2026-02-01' },
], { now: '2026-02-10' }).length, 0, 'irregular gaps must not pass on median alone');
assert.equal(detectRecurringTransactions([
  { description: 'OLD SERVICE', amount: -20, post_date: '2024-01-01' },
  { description: 'OLD SERVICE', amount: -20, post_date: '2024-02-01' },
  { description: 'OLD SERVICE', amount: -20, post_date: '2024-03-01' },
], { now: '2026-08-06' }).length, 0, 'inactive history must not inflate current totals');
assert.equal(detectRecurringTransactions([
  { description: 'TRANSFER', amount: -50, post_date: '2026-06-01', relationship_type: 'internal_transfer' },
  { description: 'TRANSFER', amount: -50, post_date: '2026-07-01', relationship_type: 'internal_transfer' },
  { description: 'TRANSFER', amount: -50, post_date: '2026-08-01', relationship_type: 'internal_transfer' },
], { now: '2026-08-06' }).length, 0, 'relationships are excluded from recurring spend');
const nameOf = (description) => detectRecurringTransactions(['2026-05-01', '2026-06-01', '2026-07-01']
  .map((post_date) => ({ description, amount: 50, post_date })), { now: '2026-07-10' })[0].merchant;
assert.deepStrictEqual(['CTRLINK PENSION 011P2475603410708A Received', 'Direct Credit 880679 CITIBANK, Etsy', 'Paid to 1234 5678 9012 Bob',
  'AMZNPRIMEAU123456 SYDNEY', 'Transfer from xx8652 Kim', '7-ELEVEN 2045'].map(nameOf),
['CTRLINK PENSION Received', 'Direct Credit CITIBANK, Etsy', 'Paid to Bob',
  'AMZNPRIMEAU123456 SYDNEY', 'Transfer from xx8652 Kim', '7-ELEVEN 2045'], 'names lose reference numbers, never the name itself');
console.log('✓ recurring income, bills, and subscriptions are classified');

// Two pays with the same words, into different accounts: together they look irregular.
{
  const { detectTransactionRelationships } = require('../services/transaction-relationships');
  const months = ['09', '10', '11', '12'];
  const pay = (account_reference, amount, day) => months.map((month, i) => ({ id: `${amount}${i}`, description: `Payroll Credit ACME ${i}81923`, amount, post_date: `2026-${month}-${day}`, account_reference }));
  const find = (rows) => detectRecurringTransactions(rows, { now: '2026-12-20' });
  const pays = find([...pay('bankfeed-a:one', 1590, '03'), ...pay('bankfeed-a:two', 9811, '01')]);
  assert.deepEqual(pays.map((r) => [r.kind, r.averageAmount, r.cadence, r.nextEstimate, r.account_reference]).sort((a, b) => a[1] - b[1]),
    [['income', 1590, 'monthly', '2027-01-03', 'bankfeed-a:one'], ['income', 9811, 'monthly', '2027-01-01', 'bankfeed-a:two']]);
  // A decision is saved under the key, so each has its own, at most 80 characters, the same every time.
  assert.equal(new Set(pays.map((r) => r.merchant_key)).size, 2);
  assert.ok(pays.every((r) => r.merchant_key.startsWith('payroll credit #') && r.merchant_key.length <= 80));
  assert.deepEqual(find([...pay('bankfeed-a:two', 9811, '01'), ...pay('bankfeed-a:one', 1590, '03')]).map((r) => r.merchant_key).sort(), pays.map((r) => r.merchant_key).sort());
  // One biller paid from two accounts in turn is still one bill, with its usual key.
  const shared = months.map((month, i) => ({ description: 'AGL ENERGY', amount: -80, post_date: `2026-${month}-05`, account_reference: i % 2 ? 'a:1' : 'a:2' }));
  assert.deepEqual(find(shared).map((r) => [r.merchant_key, r.occurrences]), [['agl energy', 4]]);
  // Accounts that are irregular by themselves stay out.
  assert.equal(find([10, 45, 900, 700].flatMap((amount, i) => pay(`a:${i % 2}`, amount, '09'))).length, 0);

  // A repayment on the member's own loan is a bill. The side the loan received is not income.
  const loan = months.flatMap((month, i) => [
    { id: 100 + i, description: 'Transfer to Home Loan xx6177', amount: -4187.21, post_date: `2026-${month}-02`, account_reference: 'a:offset' },
    { id: 200 + i, description: 'Loan Repayment, Transfer from Offset', amount: 4187.21, post_date: `2026-${month}-02`, account_reference: 'a:loan', on_debt: true, on_loan: true },
  ]);
  const saving = loan.map((row) => ({ ...row, on_debt: false, on_loan: false }));
  const mark = (rows) => { const found = detectTransactionRelationships(rows); return rows.map((row) => {
    const hit = found.find((r) => r.transaction_ids.includes(row.id));
    return { ...row, relationship_type: hit?.type, loan_repayment: hit?.loan_payment_id === row.id };
  }); };
  assert.deepEqual(find(mark(loan)).map((r) => [r.kind, r.averageAmount, r.occurrences, r.loan_repayment]), [['bill', 4187.21, 4, true]]);
  assert.equal(find(mark(saving)).length, 0, 'moving money to savings is not a bill');
  assert.equal(find(mark(loan.map((row) => ({ ...row, on_loan: false })))).length, 0, 'paying a connected card is not a loan repayment');
  // The loan's side of the latest one has not arrived yet: it is still a repayment.
  assert.equal(find(mark(loan.filter((row) => row.id !== 203)))[0].loan_repayment, true);
  // Drawing on a loan is not a repayment.
  assert.equal(find(mark(loan.map((row) => ({ ...row, amount: -row.amount })))).length, 0);

  // Both monthly: together they would pass for one fortnightly pay of the average.
  const apart = find([...pay('a:one', 2000, '01'), ...pay('a:two', 2200, '15')]);
  assert.deepEqual(apart.map((r) => [r.cadence, r.averageAmount]).sort((a, b) => a[1] - b[1]), [['monthly', 2000], ['monthly', 2200]]);

  // What the member decided about the first pay stays with it once a second one is connected.
  import('../shared/recurring.mjs').then(({ keepSavedKeys, mergeRecurring, applyCancellations }) => {
    const numbered = [...pay('a:new', 9811, '01').map((row, i) => ({ ...row, id: 50 + i })), ...pay('a:old', 1590, '03').map((row, i) => ({ ...row, id: 1 + i }))];
    const today = new Date(2026, 11, 20);
    const key = 'payroll credit';
    const shown = (rows, saved = [key]) => mergeRecurring(keepSavedKeys(find(numbered), saved), rows, today).map((r) => [r.averageAmount, r.source, Boolean(r.confirmed)]);
    assert.deepEqual(shown([{ source_key: key, status: 'dismissed' }]), [[9811, 'detected', false]]);
    assert.deepEqual(shown([{ source_key: key, status: 'confirmed' }]), [[9811, 'detected', false], [1590, 'detected', true]]);
    assert.deepEqual(shown([{ id: 7, source_key: key, status: 'active', name: 'Pay', amount: 1590, frequency: 'monthly', kind: 'income', next_date: '2027-01-03' }]).map((r) => r[0]), [9811, 1590]);
    const edited = mergeRecurring(find(mark(loan)), [{ id: 8, source_key: 'home loan', status: 'active', name: 'Mortgage', amount: 4187.21, frequency: 'monthly', kind: 'bill', next_date: '2026-12-28' }], today);
    assert.deepEqual(edited.map((r) => [r.merchant, r.source, r.loan_repayment]), [['Mortgage', 'manual', true]], 'an edited repayment is still a repayment');
    const second = find(numbered).find((r) => r.averageAmount === 9811);
    const [mine] = mergeRecurring([second], [{ id: 9, source_key: second.merchant_key, status: 'active', name: 'Main pay', amount: 9811, frequency: 'monthly', kind: 'income', next_date: '2027-01-01' }], today);
    assert.deepEqual([mine.merchant, mine.account_reference, mine.description], ['Main pay', 'a:new', second.description], 'and still finds its own payments');
    const kept = keepSavedKeys(find(numbered), [key]);
    const { active, cancelled } = applyCancellations(mergeRecurring(kept, [], today), [{ key, name: 'Pay', cancelled_on: '2026-12-10' }], kept);
    assert.deepEqual([active.map((r) => r.averageAmount), cancelled.map((r) => r.averageAmount)], [[9811], [1590]]);
    assert.ok(keepSavedKeys(find(numbered), []).every((r) => r.merchant_key.includes('#') && r.former_key === undefined));
  }).catch((error) => { console.error(error); process.exit(1); });
}
