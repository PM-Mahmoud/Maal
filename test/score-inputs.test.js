'use strict';
// Deterministic tests for lib/score-inputs.js: records → the facts the
// HelloMaal Score formula reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const { accountDetail, spendingFacts, chooseExpenses, profileFacts, yearGrowth } = require('../lib/score-inputs');
const { homeRepayments } = require('../lib/score-formula');

const TODAY = new Date('2026-12-22T00:00:00Z');
const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);

test('debts are split by type, with strings from Postgres added as numbers', () => {
  const d = accountDetail({
    properties: [{ mortgage_balance: '300000', mortgage_rate: '5.5', rental_income: '26000' }],
    debts: [
      { kind: 'credit_card', balance: '4000', min_payment: '0' }, { kind: 'credit_card', balance: '6000', min_payment: '150' },
      { kind: 'car', balance: '20000', min_payment: '500', owner: 'partner' }, { kind: 'hecs', balance: '18000' },
      { kind: 'mortgage', balance: '100000', min_payment: '900' }, { kind: 'personal', balance: '9000', include_in_net_worth: false },
    ],
    superAccounts: [{ balance: '80000', owner: 'me' }, { balance: '50000', owner: 'partner' }],
  });
  assert.equal(d.homeLoan, 400000);
  assert.equal(Math.round(d.homeRepayments), Math.round(homeRepayments(300000, 0.055) + 10800));
  assert.equal(d.cards, 10000);
  assert.equal(d.hecs, 18000);
  assert.equal(d.debt, 30000); // cards + car, not the hidden loan
  assert.equal(d.debtRepayments, 4000 * 0.24 + 1800 + 6000);
  assert.equal(d.partnerSuper, 50000);
  assert.equal(d.partnerDebts, true);
  assert.equal(d.householdMoney, true);
  assert.equal(d.rent, 26000);
});

test('a home loan counts the same on the property or as a debt', () => {
  const onProperty = accountDetail({ properties: [{ value: 800000, mortgage_balance: 400000 }] });
  const asDebt = accountDetail({ properties: [{ value: 800000 }], debts: [{ kind: 'mortgage', balance: 400000 }] });
  assert.equal(onProperty.homeLoan, asDebt.homeLoan);
  assert.equal(onProperty.homeRepayments, asDebt.homeRepayments);
  assert.equal(asDebt.debt, 0);
  const facts = (d, over) => profileFacts({ annual_income: 100000, score_detail: d, ...over });
  assert.equal(facts(onProperty, { property_mortgage_balance: 400000 }).homeLoan, facts(asDebt, { total_debt: 400000, property_mortgage_balance: 0 }).homeLoan);
  assert.equal(facts(asDebt, { total_debt: 400000 }).debt, 0);
});

const month = (n, extra = []) => [
  { amount: '6000', post_date: day(n * 30 + 5), category_group: 'Income' },
  { amount: '-2400', post_date: day(n * 30 + 10), category_group: 'Housing' },
  { amount: '-2500', post_date: day(n * 30 + 20), category_group: 'Food & Dining' },
  { amount: '100', post_date: day(n * 30 + 21), category_group: 'Shopping' }, // refund
  ...extra,
];

test('spending share comes from about three months of visible pay and spending', () => {
  const rows = [...month(0), ...month(1), ...month(2)];
  const s = spendingFacts(rows, { today: TODAY, income: 95000 });
  assert.equal(s.days, 82);
  assert.equal(s.share, 0.8); // (2,400 + 2,500 − 100) / 6,000
  assert.equal(s.monthly, Math.round((14400 / 82) * (365.25 / 12)));
  // Transfers between own accounts and pending rows change nothing.
  const noise = [{ amount: -5000, post_date: day(3), relationship_type: 'internal_transfer' }, { amount: -900, post_date: day(2), status: 'pending', category_group: 'Shopping' }];
  assert.deepEqual(spendingFacts([...rows, ...noise], { today: TODAY, income: 95000 }), s);
});

test('no spending share when the picture is incomplete', () => {
  assert.equal(spendingFacts([...month(0), ...month(1)], { today: TODAY, income: 95000 }).share, null); // too short
  const noPay = [...month(0), ...month(1), ...month(2)].filter((r) => r.category_group !== 'Income');
  assert.equal(spendingFacts(noPay, { today: TODAY, income: 95000 }).share, null);
  // Most of the pay goes to an account we can't see.
  const hidden = [0, 1, 2].flatMap((n) => month(n, [{ amount: -3000, post_date: day(n * 30 + 6), category_group: 'Transfers' }]));
  assert.deepEqual(spendingFacts(hidden, { today: TODAY, income: 95000 }), { days: 82, monthly: null, share: null });
  assert.deepEqual(spendingFacts(null, { today: TODAY }), { days: 0, monthly: null, share: null });
});

test('monthly expenses: three months of transactions, then stated, then the budget', () => {
  const long = { days: 82, monthly: 5000 };
  const short = { days: 40, monthly: 5000 };
  const budgets = [{ category_group: null, monthly_amount: '4200' }, { category_group: 'Housing', monthly_amount: '2000' }];
  assert.deepEqual(chooseExpenses({ spending: long, stated: 3000, budgets }), { expenses: 5000, source: 'transactions' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: '3000', budgets }), { expenses: 3000, source: 'stated' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: 0, budgets }), { expenses: 4200, source: 'budget' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: 0, budgets: budgets.slice(1) }), { expenses: 2000, source: 'budget' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: 0, budgets: null }), { expenses: 5000, source: 'transactions' });
  assert.deepEqual(chooseExpenses({ spending: null, stated: 0, budgets: [] }), { expenses: null, source: null });
});

const fp = (financial_profile, over = {}) => profileFacts({ onboarding_data: { financial_profile }, ...over });

test('"no debt" needs the member to say so or to have added accounts', () => {
  assert.equal(profileFacts({}).debt, null);
  assert.equal(fp({ credit_card: false, bnpl: false, car_loan: false }).debt, 0);
  assert.equal(fp({ credit_card: false }).debt, null);
  assert.equal(profileFacts({ score_detail: accountDetail({ cashAccounts: [{ balance: 0 }] }) }).debt, 0);
});

test('a loan the member mentions without a balance leaves debt unknown', () => {
  const cash = { score_detail: accountDetail({ cashAccounts: [{ balance: 100 }] }) };
  assert.equal(fp({ car_loan: true }, cash).debt, null);
  assert.equal(fp({ housing: 'mortgage' }, cash).debt, null);
  assert.equal(fp({ housing: 'mortgage' }, cash).debtMissing, true);
  assert.equal(fp({ credit_card: true }, cash).debt, 0); // a card paid in full owes nothing
});

test('a card balance within a month of spending is not treated as carried', () => {
  const detail = accountDetail({ debts: [{ kind: 'credit_card', balance: 7000 }] });
  assert.equal(profileFacts({ score_detail: detail, monthly_expenses: 5000 }).cardCarried, 2000);
  assert.equal(profileFacts({ score_detail: detail, monthly_expenses: 8000 }).cardCarried, 0);
});

test('$0 cash counts only when an account is recorded', () => {
  assert.equal(profileFacts({ cash_savings: 0 }).cash, null);
  assert.equal(profileFacts({ cash_savings: 0, score_detail: accountDetail({ cashAccounts: [{ balance: '0' }] }) }).cash, 0);
});

test('a year of growth counts only when the snapshots cover what the member has now', () => {
  assert.equal(yearGrowth({ now: 184000, then: 160000 }, 190000), 24000);
  assert.equal(yearGrowth({ now: 5627, then: 5064 }, 184320), null); // only one account was tracked
  assert.equal(yearGrowth({ now: -20000, then: -26000 }, -21000), 6000);
  assert.equal(yearGrowth(null, 184320), null);
});

test('age, work and family facts', () => {
  assert.equal(profileFacts({}).age, null); // never assumed
  assert.equal(profileFacts({ onboarding_data: { age_band: '40-49' } }).age, 45);
  assert.equal(profileFacts({ age: 52, onboarding_data: { age_band: '40-49' } }).age, 52);
  const retired = profileFacts({ age: 61, onboarding_data: { employment_status: 'retired', partner: { name: 'Sam' }, dependants: 0 } });
  assert.equal(retired.working, false);
  assert.equal(retired.noIncome, true);
  assert.equal(retired.couple, true);
  assert.equal(profileFacts({ onboarding_data: { employment_status: 'self_employed' } }).sgRate, 0);
  assert.equal(profileFacts({ onboarding_data: { employment_status: 'full_time' } }).sgRate, null);
  assert.equal(fp({ sg_rate: 15 }).sgRate, 0.15);
});

test('own super leaves out a partner’s account', () => {
  const detail = accountDetail({ superAccounts: [{ balance: 80000 }, { balance: 50000, owner: 'partner' }] });
  const f = profileFacts({ super_balance: '130000', score_detail: detail });
  assert.equal(f.superBalance, 80000);
  assert.equal(f.partnerSuper, 50000);
});

test('protection answers stay unanswered until given, and only a signed will counts', () => {
  const f = fp({ tpd: true, life_cover: false });
  assert.equal(f.lifeCover, true);
  assert.equal(f.incomeProtection, null);
  assert.equal(f.will, null);
  assert.equal(fp({}, { score_inputs: { willSigned: false } }).will, false);
  assert.equal(fp({}, { score_inputs: { willSigned: true } }).will, true);
  assert.equal(fp({ will: true }, { score_inputs: { willSigned: false } }).will, true);
  // Cover recorded at the old sign-up still counts.
  assert.equal(profileFacts({ insurance_cover: 'full' }).incomeProtection, true);
  assert.equal(profileFacts({ insurance_cover: 'partial' }).lifeCover, true);
});
