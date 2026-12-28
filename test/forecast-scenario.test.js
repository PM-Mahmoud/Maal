'use strict';
// Deterministic tests for Forecast scenario validation, balances, wizard
// setup and the summary number guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const s = require('../lib/forecast-scenario');
const { project } = require('../lib/forecast-engine');
const summary = require('../lib/forecast-summary');

const AS_OF = '2026-11-30';

test('ageOn counts whole years and handles birthdays', () => {
  assert.equal(s.ageOn('1994-12-01', AS_OF), 31);
  assert.equal(s.ageOn('1994-11-30', AS_OF), 32);
  assert.equal(s.ageOn('not a date', AS_OF), null);
});

test('validateSettings keeps known fields, applies defaults and reports errors', () => {
  const ok = s.validateSettings({ dateOfBirth: '1994-03-02', state: 'nsw', annualIncome: '95000', monthlyExpenses: 3200, lifestyle: 'frugal', retirementAge: 65, user_id: 9 }, { asOf: AS_OF });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.settings.state, 'NSW');
  assert.equal(ok.settings.annualIncome, 95000);
  assert.equal(ok.settings.incomeGrowthPct, 3);
  assert.equal(ok.settings.lifeExpectancy, 92);
  assert.equal('user_id' in ok.settings, false);

  const bad = s.validateSettings({ dateOfBirth: '2015-01-01', annualIncome: -5, retirementAge: 30, lifestyle: 'custom' }, { asOf: AS_OF });
  assert.ok(bad.errors.dateOfBirth);
  assert.ok(bad.errors.annualIncome);
  assert.ok(bad.errors.retirementAge);
  assert.ok(bad.errors.retirementSpendMonthly, 'custom lifestyle needs an amount');
  assert.ok(s.validateSettings({ retirementAge: 80, lifeExpectancy: 75 }, { asOf: AS_OF }).errors.retirementAge);
});

test('validateSettings keeps the number of dependants when dates of birth are missing', () => {
  const count = (x) => s.validateSettings(x, { asOf: AS_OF }).settings.dependants;
  assert.equal(count({ dependants: 2, dependantsDob: [] }), 2);
  assert.equal(count({ dependants: 2 }), 2);
  assert.equal(count({ dependants: 3, dependantsDob: ['2018-01-01'] }), 3);
  assert.equal(count({ dependantsDob: ['2018-01-01', '2020-01-01'] }), 2);
  assert.equal(count({ dependants: 0, dependantsDob: [] }), 0);
  const blank = s.validateSettings({ dependants: 2, dependantsDob: ['', '2018-01-01'] }, { asOf: AS_OF });
  assert.deepEqual([blank.settings.dependants, blank.settings.dependantsDob, blank.errors], [2, ['2018-01-01'], {}]);
});

test('validateEvents normalises fields per type and rejects bad input', () => {
  const { events, errors } = s.validateEvents([
    { id: 'home-1', type: 'buy_home', year: 2028, price: '750000', depositPct: 10, loanTermYears: 30, interestRate: 6.2, paymentType: 'loan', region: 'VIC', payingRent: true, currentRent: 2200 },
    { type: 'windfall', year: 2030, amount: 20000 },
  ], { asOf: AS_OF });
  assert.deepEqual(errors, {});
  assert.equal(events[0].price, 750000);
  assert.equal(events[0].title, 'Buy a home');
  assert.equal(events[0].region, 'VIC');
  assert.equal(events[1].id, 'e2');
  assert.equal(events[1].destination, 'investments');

  const bad = s.validateEvents([{ type: 'rocket', year: 2030 }, { type: 'have_kid', year: 1990 }, { type: 'custom', year: 2030 }], { asOf: AS_OF });
  assert.ok(bad.errors[0].type);
  assert.ok(bad.errors[1].year);
  assert.ok(bad.errors[1].costPerYear);
  assert.ok(bad.errors[2].amount);
  assert.ok(s.validateEvents(new Array(31).fill({ type: 'windfall', year: 2030, amount: 1 }), { asOf: AS_OF }).errors.list);
});

test('balances match the shared asset summary and split debts by kind', () => {
  const records = {
    summary: { cashTotal: '21000', investmentsTotal: 20600, superTotal: 68500, propertyTotal: 0, propertyMortgageTotal: 0, debtsTotal: 40600, otherAssetsTotal: 0 },
    debts: [
      { label: 'HECS-HELP', kind: 'hecs', balance: '23400' },
      { label: 'Car loan', kind: 'car_loan', balance: 11200 },
      { label: 'Visa', kind: 'credit_card', balance: 3000 },
      { label: 'Hidden', kind: 'personal_loan', balance: 999, include_in_net_worth: false },
    ],
  };
  const b = s.balancesFromRecords(records);
  assert.equal(b.cash, 21000);
  assert.equal(b.hecs, 23400);
  assert.equal(b.loans, 11200);
  assert.equal(b.creditCards, 3000);
  assert.equal(b.otherDebts, 3000, 'remainder keeps the total identical to the summary');
  const liabilities = b.mortgage + b.loans + b.creditCards + b.hecs + b.otherDebts;
  assert.equal(liabilities, 40600);
});

test('buildSetup prefills from the profile and groups accounts by institution', () => {
  const records = {
    profile: { age: 32, date_of_birth: '1994-03-02', address: { state: 'qld', postcode: '4000' }, dependants: 1, annual_income: 95000, monthly_expenses: 3200, retirement_age: 65 },
    summary: { incomeTotal: 0 },
    debts: [{ label: 'Car loan', kind: 'car_loan', balance: 11200, interest_rate: 8.5 }],
    accounts: {
      cash: [{ label: 'Everyday', institution: 'Commonwealth Bank', balance: 2400 }, { label: 'Savings', institution: 'Commonwealth Bank', balance: 18600 }],
      investments: [], super: [{ label: 'Balanced', fund_name: 'AustralianSuper', balance: 68500 }], properties: [], other: [],
    },
  };
  const setup = s.buildSetup(records, { asOf: AS_OF });
  assert.equal(setup.defaults.state, 'QLD');
  assert.equal(setup.defaults.dependants, 1);
  assert.equal(setup.defaults.retirementAge, 65);
  assert.equal(setup.accounts[0].institution, 'Commonwealth Bank');
  assert.equal(setup.accounts[0].accounts.length, 2);
  assert.equal(setup.liabilities[0].kind, 'loans');
  assert.ok(setup.lifestyle.couple.reasonable > setup.lifestyle.single.reasonable);
  assert.equal(setup.rules.fy, '2026-27');
  assert.equal(s.currentAge({ dateOfBirth: '1994-03-02' }, records.profile, AS_OF), 32);
  assert.equal(s.currentAge({}, { age: 40 }, AS_OF), 40);
});

const sample = () => project({
  asOf: AS_OF, age: 32,
  balances: { cash: 21000, investments: 20600, super: 68500, loans: 11200, hecs: 23400 },
  settings: { annualIncome: 95000, monthlyExpenses: 3200, lifestyle: 'reasonable', retirementAge: 67, lifeExpectancy: 92 },
}, { runs: 50, suggestions: false });

test('engine summary only uses engine numbers', () => {
  const p = sample();
  const text = summary.engineSummary(p);
  assert.ok(text.includes('$75,500'));
  assert.ok(summary.acceptAiSummary(text, p), 'the engine text passes its own guard');
});

test('AI summary guard rejects invented numbers and advice wording', () => {
  const p = sample();
  const facts = summary.summaryFacts(p).join(' ');
  assert.ok(facts.includes('Current net worth: $75,500.'));
  assert.equal(summary.acceptAiSummary('Your net worth grows to $12,345,678 by 92.', p), false);
  assert.equal(summary.acceptAiSummary('You should salary sacrifice more.', p), false);
  assert.equal(summary.acceptAiSummary(`Starting from $75,500, your savings last to age 92.`, p), true);
  assert.equal(summary.acceptAiSummary('', p), false);
  const prompt = summary.summaryPrompt(p);
  assert.equal(prompt[0].role, 'system');
  assert.ok(prompt[1].content.includes('$75,500'));
});

test('a saved event stays valid after its year has passed (HEL-373)', () => {
  const at = (year, asOf) => s.validateEvents([{ id: 'w', type: 'windfall', year, amount: 5000 }], { asOf });
  assert.deepEqual(at(2026, '2027-01-05').errors, {});
  assert.equal(at(2026, '2027-01-05').events[0].year, 2026);
  assert.match(at(2025, '2027-01-05').errors[0].year, /from 2027 to 2107/);
  assert.ok(at(2025, '2026-12-24').errors[0].year);
});
