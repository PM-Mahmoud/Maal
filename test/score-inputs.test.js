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
    superAccounts: [{ balance: '80000' }, { balance: '50000' }],
  });
  assert.equal(d.homeLoan, 400000);
  assert.equal(Math.round(d.homeRepayments), Math.round(homeRepayments(300000, 0.055) + 10800));
  assert.equal(d.cards, 10000);
  assert.equal(d.hecs, 18000);
  assert.equal(d.debt, 30000); // cards + car, not the hidden loan
  assert.equal(d.debtRepayments, 4000 * 0.24 + 1800 + 6000);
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
  ...[1, 8, 15, 20, 26].map((d) => ({ amount: '-500', post_date: day(n * 30 + d), category_group: 'Food & Dining' })),
  { amount: '100', post_date: day(n * 30 + 21), category_group: 'Shopping' }, // refund
  ...extra,
];

test('spending share comes from about three months of visible pay and spending', () => {
  const rows = [...month(0), ...month(1), ...month(2)];
  const s = spendingFacts(rows, { today: TODAY, income: 95000 });
  assert.equal(s.days, 87);
  assert.equal(s.share, 0.8); // (2,400 + 2,500 − 100) / 6,000
  assert.equal(s.monthly, Math.round((14400 / 87) * (365.25 / 12)));
  // Sydney's morning: an entry dated today is ahead of the UTC clock, and is a full day like any other.
  const withToday = [...rows, { amount: -20, post_date: day(0), category_group: 'Groceries', status: 'posted' }];
  assert.deepEqual(spendingFacts(withToday, { today: new Date(TODAY.getTime() - 2 * 3600000), income: 95000 }),
    spendingFacts(withToday, { today: TODAY, income: 95000 }));
  // Transfers between own accounts and pending rows change nothing.
  const noise = [{ amount: -5000, post_date: day(3), relationship_type: 'internal_transfer' }, { amount: -900, post_date: day(2), status: 'pending', category_group: 'Shopping' }];
  assert.deepEqual(spendingFacts([...rows, ...noise], { today: TODAY, income: 95000 }), s);
});

test('a few old rows never stand in for three months of spending', () => {
  const member = { today: TODAY, income: 90000 };
  const one = spendingFacts([{ amount: -50, post_date: day(80), category_group: 'Shopping' }], member);
  assert.deepEqual(one, { days: 1, monthly: null, share: null });
  assert.deepEqual(chooseExpenses({ spending: one, stated: 4000, budgets: [] }), { expenses: 4000, source: 'stated' });
  // One month's statement, two months old.
  const statement = Array.from({ length: 30 }, (_, i) => ({ amount: -133, post_date: day(60 + i), category_group: 'Shopping' }));
  const month1 = spendingFacts(statement, member);
  assert.deepEqual(month1, { days: 30, monthly: Math.round((3990 / 30) * (365.25 / 12)), share: null });
  assert.equal(chooseExpenses({ spending: month1, stated: 4000, budgets: [] }).source, 'stated');
  // Only the coffees are recorded: every week has a row, but far too little.
  const coffees = Array.from({ length: 85 }, (_, i) => ({ amount: -6, post_date: day(i), category_group: 'Food & Dining' }));
  assert.equal(spendingFacts(coffees, member).monthly, null);
  assert.equal(spendingFacts(coffees, { today: TODAY, income: 0 }).monthly, null); // also with no income recorded
  // Recorded spending well under what the member told us isn't the whole picture.
  assert.equal(chooseExpenses({ spending: { days: 82, monthly: 2000 }, stated: 4000, budgets: [] }).source, 'stated');
});

test('pay from a shop or university isn’t read as a refund', () => {
  const spend = [...month(0), ...month(1), ...month(2)].filter((r) => r.category_group !== 'Income');
  const pay = (description, amount) => [0, 1, 2].map((n) => ({ amount, description, post_date: day(n * 30 + 5) }));
  const share = (rows) => spendingFacts([...spend, ...rows], { today: TODAY, income: 95000 }).share;
  assert.equal(share(pay('UNIVERSITY OF SYDNEY SALARY', 6000)), 0.8);
  assert.equal(share(pay('WOOLWORTHS GROUP', 6000)), 0.8);
});

test('days since the last import don’t count as days without spending', () => {
  const daily = (from) => Array.from({ length: 90 - from }, (_, i) => ({ amount: -100, post_date: day(from + i), category_group: 'Shopping' }));
  for (const from of [0, 14, 20, 30]) assert.equal(spendingFacts(daily(from), { today: TODAY, income: 90000 }).monthly, 3044);
  // An import that stopped a month ago covers too little to replace a stated figure.
  assert.equal(chooseExpenses({ spending: spendingFacts(daily(30), { today: TODAY }), stated: 4000, budgets: [] }).source, 'stated');
});

test('small money in from a shop is neither pay nor a refund unless it says so', () => {
  const spend = Array.from({ length: 13 }, (_, i) => ({ amount: -600, post_date: day(i * 7), category_group: 'Food & Dining' }));
  const weekly = (description) => spendingFacts([...spend, ...spend.map((r) => ({ amount: 450, description, post_date: r.post_date }))], { today: TODAY }).monthly;
  const alone = spendingFacts(spend, { today: TODAY }).monthly;
  assert.equal(weekly('WOOLWORTHS GROUP LIMITED'), alone);
  const back = { amount: 85, description: 'WOOLWORTHS REFUND', post_date: day(3) };
  assert.equal(spendingFacts([...spend, back], { today: TODAY }).monthly, Math.round(((7800 - 85) / 85) * (365.25 / 12)));
});

test('a high earner who spends little still gets their spending measured', () => {
  const rows = Array.from({ length: 13 }, (_, i) => ({ amount: -1250, post_date: day(i * 7), category_group: 'Shopping' }));
  assert.ok(spendingFacts(rows, { today: TODAY, income: 350000 }).monthly > 5000);
});

test('the type a member chose beats the debt’s name', () => {
  const d = accountDetail({ debts: [{ kind: 'car', label: 'Credit Union SA', balance: 9000 }, { kind: 'personal', label: 'Loan to help Mum', balance: 4000 }, { kind: 'other', label: 'HECS', balance: 20000 }] });
  assert.equal(d.cards, 0);
  assert.equal(d.debt, 13000);
  assert.equal(d.hecs, 20000);
});

test('no spending share when the picture is incomplete', () => {
  assert.equal(spendingFacts([...month(0), ...month(1)], { today: TODAY, income: 95000 }).share, null); // too short
  const noPay = [...month(0), ...month(1), ...month(2)].filter((r) => r.category_group !== 'Income');
  assert.equal(spendingFacts(noPay, { today: TODAY, income: 95000 }).share, null);
  // Most of the pay goes to an account we can't see.
  const hidden = [0, 1, 2].flatMap((n) => month(n, [{ amount: -3000, post_date: day(n * 30 + 6), category_group: 'Transfers' }]));
  assert.deepEqual(spendingFacts(hidden, { today: TODAY, income: 95000 }), { days: 87, monthly: null, share: null });
  assert.deepEqual(spendingFacts(null, { today: TODAY }), { days: 0, monthly: null, share: null });
});

test('monthly expenses: three months of transactions, then stated, then the budget', () => {
  const long = { days: 82, monthly: 5000 };
  const short = { days: 40, monthly: 5000 };
  const budgets = [{ category_group: null, monthly_amount: '4200' }, { category_group: 'Housing', monthly_amount: '2000' }];
  assert.deepEqual(chooseExpenses({ spending: long, stated: 3000, budgets }), { expenses: 5000, source: 'transactions' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: '3000', budgets }), { expenses: 3000, source: 'stated' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: 0, budgets }), { expenses: 4200, source: 'budget' });
  assert.deepEqual(chooseExpenses({ spending: short, stated: 0, budgets: budgets.slice(1) }), { expenses: 5000, source: 'transactions' }); // one category isn't the total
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

test('typed amounts fill gaps, and an account beats them', () => {
  const typed = { cash_estimate: 9000, housing: 'mortgage', home_value: 800000, home_loan: 400000, credit_card: true, bnpl: false, car_loan: true, debt_estimate: 12000 };
  const alone = fp(typed);
  assert.deepEqual([alone.cash, alone.property, alone.homeLoan, alone.debt, alone.homeRepayments, alone.debtRepayments], [9000, 800000, 400000, 12000, null, null]);
  const detail = accountDetail({
    cashAccounts: [{ balance: 3000 }], properties: [{ value: 750000, mortgage_balance: 380000 }], debts: [{ kind: 'car', balance: 7000, min_payment: 300 }, { kind: 'hecs', balance: 15000 }],
  });
  const both = fp(typed, { cash_savings: 3000, property_value: 750000, property_mortgage_balance: 380000, total_debt: 22000, hecs_balance: 18000, score_detail: detail });
  assert.deepEqual([both.cash, both.property, both.homeLoan, both.debt, both.debtRepayments, both.hecs], [3000, 750000, 380000, 7000, 3600, 15000]);
});

test('typed home and loan amounts stop counting when the answer above them changes', () => {
  const f = fp({ housing: 'rent', home_value: 800000, home_loan: 400000, credit_card: false, bnpl: false, car_loan: false, debt_estimate: 12000 });
  assert.deepEqual([f.property, f.homeLoan, f.debt], [0, 0, 0]);
});

test('$0 counts when it is an answer', () => {
  assert.equal(fp({ cash_estimate: 0 }).cash, 0);
  assert.equal(fp({ no_super: true }).superBalance, 0);
  assert.equal(fp({}).superBalance, null);
  assert.equal(fp({ credit_card: true, bnpl: false, car_loan: false, debt_estimate: 0 }).debt, 0);
  assert.equal(fp({ credit_card: false, bnpl: false, car_loan: true, debt_estimate: 0 }).debt, null); // a car loan has a balance
});

test('a removed partner stops counting, though their answers stay stored', () => {
  const profile = (partner) => ({
    annual_income: 60000, age: 40, cash_savings: 20000,
    onboarding_data: { employment_status: 'full_time', partner, financial_profile: { partner_annual_income: 150000 } },
  });
  assert.equal(profileFacts(profile({ name: 'Sam' })).partnerIncome, 150000);
  assert.equal(profileFacts(profile(null)).partnerIncome, 0);
});
