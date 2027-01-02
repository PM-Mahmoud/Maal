'use strict';
// Budgets that follow payday (HEL-405): shared/pay-cycle.mjs and
// services/pay-budget.js. No database.

const assert = require('node:assert/strict');
const test = require('node:test');

const load = () => import('../shared/pay-cycle.mjs');
const day = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 15, 30); };

test('a fortnight is 26 in a year, and an amount typed per pay comes back to the cent', async () => {
  const { monthlyFromPay, perPay } = await load();
  assert.equal(monthlyFromPay(500, 'fortnightly'), 1083.33);
  assert.equal(perPay(1083.33, 'fortnightly'), 500);
  assert.equal(monthlyFromPay('150', 'weekly'), 650);
  assert.equal(perPay('2600.00', 'weekly'), 600);
  for (const period of ['weekly', 'fortnightly', 'monthly']) {
    for (let cents = 1; cents < 1_000_000; cents += 137) {
      assert.equal(perPay(monthlyFromPay(cents / 100, period), period), cents / 100, `${cents} ${period}`);
    }
    assert.equal(perPay(monthlyFromPay(2_000_000.01, period), period), 2_000_000.01);
  }
});

test('the pay period runs from payday to the day before the next, whichever payday was given', async () => {
  const { payPeriod } = await load();
  const at = (period, payday, today) => { const p = payPeriod({ period, payday }, day(today)); return [p.start, p.end, p.day, p.days_left]; };
  for (const payday of ['2027-01-07', '2026-12-24', '2025-06-26', '2027-04-01']) {
    assert.deepEqual(at('fortnightly', payday, '2027-01-07'), ['2027-01-07', '2027-01-20', 1, 14], payday);
    assert.deepEqual(at('fortnightly', payday, '2027-01-06'), ['2026-12-24', '2027-01-06', 14, 1], payday);
  }
  assert.deepEqual(at('weekly', '2027-01-07', '2027-01-15'), ['2027-01-14', '2027-01-20', 2, 6]);
  assert.deepEqual(at('monthly', '2026-06-15', '2027-01-14'), ['2026-12-15', '2027-01-14', 31, 1]);
  assert.deepEqual(at('monthly', '2026-06-15', '2027-01-15'), ['2027-01-15', '2027-02-14', 1, 31]);
});

test('a month-end payday lands on the last day of shorter months and goes back to the 31st', async () => {
  const { payPeriod } = await load();
  const at = (today) => { const p = payPeriod({ period: 'monthly', payday: '2026-12-31' }, day(today)); return [p.start, p.next_payday]; };
  assert.deepEqual(at('2027-02-27'), ['2027-01-31', '2027-02-28']);
  assert.deepEqual(at('2027-02-28'), ['2027-02-28', '2027-03-31']);
  assert.deepEqual(at('2027-03-30'), ['2027-02-28', '2027-03-31']);
  assert.deepEqual(at('2028-02-29'), ['2028-02-29', '2028-03-31']);
});

test('with no pay cycle the period is the calendar month, as before', async () => {
  const { payPeriod } = await load();
  assert.deepEqual(payPeriod(null, day('2028-02-10')),
    { period: 'monthly', start: '2028-02-01', end: '2028-02-29', next_payday: '2028-03-01', days: 29, day: 10, days_left: 20 });
});

const cycle = { period: 'fortnightly', payday: '2026-12-24' }; // 24 Dec to 6 Jan
const input = {
  cycle,
  today: day('2027-01-03'),
  total: 2600,
  budgets: [{ category_group: null, monthly_amount: 2600 }, { category_group: 'Shopping', monthly_amount: 130 }],
  transactions: [
    { id: 1, post_date: '2026-12-23', amount: '-999', category_group: 'Shopping' }, // last pay
    { id: 2, post_date: '2026-12-24', amount: '-80.10', category_group: 'Shopping' },
    { id: 3, post_date: '2027-01-03', amount: -200, splits: [
      { amount: 150.2, category_group: 'Food & Dining' }, { amount: 49.8, hidden: true }] },
    { id: 4, post_date: '2027-01-04', amount: -999, category_group: 'Shopping' }, // not yet
    { id: 5, post_date: '2027-01-02', amount: -999, relationship_type: 'internal_transfer' },
    { id: 6, post_date: '2027-01-02', amount: 3000, category_group: 'Income' },
  ],
  recurring: [
    { kind: 'bill', merchant: 'Power', cadence: 'monthly', averageAmount: 130, nextEstimate: '2027-01-06' },
    { kind: 'subscription', merchant: 'Gym', cadence: 'weekly', averageAmount: 20, nextEstimate: '2027-01-04' },
    { kind: 'bill', merchant: 'Home loan', cadence: 'fortnightly', averageAmount: 900, nextEstimate: '2027-01-05', loan_repayment: true },
    { kind: 'bill', merchant: 'Rego', cadence: 'yearly', averageAmount: 780, nextEstimate: '2027-01-07' }, // next payday
    { kind: 'income', merchant: 'Pay', cadence: 'fortnightly', averageAmount: 3000, nextEstimate: '2027-01-07' },
  ],
};

test('safe to spend is the budget for this pay, less spending and the bills before payday', async () => {
  const { payBudget } = await load();
  const r = payBudget(input);
  assert.deepEqual([r.start, r.end, r.days_left], ['2026-12-24', '2027-01-06', 4]);
  assert.deepEqual([r.budget, r.spent, r.left], [1200, 230.3, 969.7]);
  assert.deepEqual(r.bills.to_come, [
    { date: '2027-01-04', name: 'Gym', amount: 20, in_budget: true },
    { date: '2027-01-05', name: 'Home loan', amount: 900, in_budget: false },
    { date: '2027-01-06', name: 'Power', amount: 130, in_budget: true },
  ]);
  assert.deepEqual([r.bills.total_to_come, r.bills.budget_to_come], [1050, 150]);
  assert.deepEqual([r.safe_to_spend, r.short, r.safe_per_day], [819.7, 0, 204.92]);
  // Power 130 × 12/26 = 60, gym 40, home loan 900, rego 780/26 = 30.
  assert.equal(r.bills.each_pay, 1030);
  assert.deepEqual(r.categories.find((c) => c.group === 'Shopping'), { group: 'Shopping', spent: 80.1, budget: 60, pct: 133.5 });
});

test('it never says a negative amount is safe, and says nothing when the bills could not be read', async () => {
  const { payBudget } = await load();
  const over = payBudget({ ...input, total: 650 });
  assert.deepEqual([over.budget, over.left, over.safe_to_spend, over.short, over.safe_per_day], [300, 69.7, 0, 80.3, 0]);
  const unread = payBudget({ ...input, recurring: null });
  assert.deepEqual([unread.left, unread.bills, unread.safe_to_spend, unread.short, unread.safe_per_day], [969.7, null, null, null, null]);
  const none = payBudget({ ...input, total: 0, budgets: [] });
  assert.deepEqual([none.budget, none.left, none.safe_to_spend, none.spent, none.bills.total_to_come], [null, null, null, 230.3, 1050]);
});

test('with no pay cycle the figures match the Home budget card', async () => {
  const { payBudget } = await load();
  const { homeBudgetSummary } = await import('../shared/home-budget.mjs');
  const recurring = [{ kind: 'subscription', merchant: 'Gym', cadence: 'weekly', averageAmount: 20, nextEstimate: '2026-12-28' }, input.recurring[2]];
  const same = { ...input, recurring, cycle: null, today: day('2026-12-20') };
  const home = homeBudgetSummary({ ...same, includeUpcoming: true });
  const pay = payBudget(same);
  assert.equal(pay.bills.budget_to_come, 20);
  assert.deepEqual([pay.budget, pay.spent, pay.bills.budget_to_come], [home.budget, home.spent, home.upcoming]);
});

test('a bill due today or late in this pay still counts until its payment is seen', async () => {
  const { payBudget } = await load();
  const rent = (nextEstimate, more) => payBudget({ ...input, transactions: [], today: day('2027-01-07'),
    recurring: [{ kind: 'bill', merchant: 'Rent', cadence: 'fortnightly', averageAmount: 900, nextEstimate, ...more }] });
  const dates = (r) => r.bills.to_come.map((b) => b.date);
  assert.deepEqual([dates(rent('2027-01-07')), rent('2027-01-07').safe_to_spend], [['2027-01-07'], 300]);
  assert.deepEqual(dates(rent('2027-01-21')), [], 'paid today: the next one is in the next pay');
  assert.deepEqual(dates(rent('2026-12-20')), ['2027-01-17'], 'missed before this pay: only the next one');
  const late = (more) => dates(payBudget({ ...input, today: day('2027-01-03'),
    recurring: [{ kind: 'bill', merchant: 'Power', cadence: 'monthly', averageAmount: 130, nextEstimate: '2027-01-01', ...more }] }));
  assert.deepEqual(late(), ['2027-01-01']);
  assert.deepEqual(late({ source: 'manual' }), [], 'a typed-in bill is taken as paid after its day');
});

test('bills in a category that is not counted stay out of safe to spend', async () => {
  const { payBudget } = await load();
  const r = payBudget({ ...input, transactions: [], excluded: ['Housing'],
    recurring: [{ kind: 'bill', merchant: 'Rent', cadence: 'monthly', averageAmount: 800, nextEstimate: '2027-01-05', category_group: 'Housing' }] });
  assert.deepEqual([r.bills.total_to_come, r.bills.budget_to_come, r.safe_to_spend], [800, 0, 1200]);
});

test('category budgets with no overall budget add up to the cent', async () => {
  const { payBudget } = await load();
  const budgets = ['A', 'B', 'C', 'D', 'E'].map((category_group) => ({ category_group, monthly_amount: 1083.33 }));
  assert.equal(payBudget({ ...input, budgets, total: 5416.65 }).budget, 2500);
});

test('the server reads only from the start of the pay period, on the Sydney day, for that member', async () => {
  const { loadPayBudget } = require('../services/pay-budget');
  const asked = [];
  const reads = {
    settings: async (id) => { asked.push(['settings', id]); return { pay_cycle: cycle }; },
    budgets: async (id) => { asked.push(['budgets', id]); return [{ id: 1, category_group: null, monthly_amount: '2600.00' }]; },
    transactions: async (id, options) => { asked.push(['transactions', id, options]); return input.transactions; },
    recurring: async (id) => { asked.push(['recurring', id]); return { recurring: input.recurring }; },
  };
  const now = new Date('2027-01-02T19:00:00Z'); // 3 January in Sydney
  const r = await loadPayBudget(7, { now, reads });
  assert.deepEqual(asked, [['settings', 7], ['budgets', 7], ['transactions', 7, { from: '2026-12-24' }], ['recurring', 7]]);
  assert.deepEqual([r.pay_cycle, r.day, r.safe_to_spend], [cycle, 11, 819.7]);

  const habit = { kind: 'bill', merchant: 'Woolworths', cadence: 'weekly', averageAmount: 150, nextEstimate: '2027-01-05', source: 'detected' };
  const shops = await loadPayBudget(7, { now, reads: { ...reads, recurring: async () => ({ recurring: [...input.recurring, habit] }) } });
  assert.equal(shops.safe_to_spend, 819.7, 'weekly groceries are not a bill');

  const withBill = async (bill) => (await loadPayBudget(7, { now, reads: { ...reads, recurring: async () => ({ recurring: [...input.recurring, bill] }) } })).safe_to_spend;
  assert.equal(await withBill({ ...habit, confirmed: true }), 669.7, 'unless the member confirmed it');
  assert.equal(await withBill({ ...habit, merchant: 'TRANSFER TO SAVINGS' }), 819.7, 'a move to savings is not spending');

  const partial = await loadPayBudget(7, { now, reads: { ...reads, recurring: async () => ({ recurring: input.recurring, incomplete: true }) } });
  assert.equal(partial.safe_to_spend, null);
  const failed = await loadPayBudget(7, { now, reads: { ...reads, recurring: async () => { throw new Error('down'); } } });
  assert.deepEqual([failed.left, failed.safe_to_spend], [969.7, null]);
});
