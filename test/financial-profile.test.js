'use strict';
// test/financial-profile.test.js — Settings → Financial profile rules
// (lib/financial-profile.js): validation, storage mapping, Done counts and
// the HelloMaal AI prompt lines. Pure; no DB.

const assert = require('assert');
const fp = require('../lib/financial-profile');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}`); console.error(`    ${e.message}`); failed++; }
}

console.log('\nfinancial profile');

test('parseMoney accepts $ and commas, rejects negatives and junk', () => {
  assert.strictEqual(fp.parseMoney('$95,000'), 95000);
  assert.strictEqual(fp.parseMoney(18200.456), 18200.46);
  assert.strictEqual(fp.parseMoney(''), null);
  assert.strictEqual(fp.parseMoney('-5'), undefined);
  assert.strictEqual(fp.parseMoney('abc'), undefined);
  assert.strictEqual(fp.parseMoney(1e9), undefined);
});

test('dependants: yes needs a count and at most one age each', () => {
  const ok = fp.validateSection('dependants', { has_dependants: true, count: 2, ages: '4, 7' });
  assert.deepStrictEqual(ok.errors, {});
  assert.strictEqual(ok.top.dependants, 2);
  assert.deepStrictEqual(ok.fp.dependant_ages, [4, 7]);
  const no = fp.validateSection('dependants', { has_dependants: false, count: 5 });
  assert.strictEqual(no.top.dependants, 0);
  assert.deepStrictEqual(no.fp.dependant_ages, []);
  assert.deepStrictEqual(fp.validateSection('dependants', {}).errors, {}, 'answers save one at a time');
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 0 }).errors.count);
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 1, ages: '4, 7' }).errors.ages);
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 2, ages: '4, x' }).errors.ages);
});

test('income and tax map to columns, existing keys and the new object', () => {
  const r = fp.validateSection('income_tax', {
    employment_status: 'full_time', partner_employment_status: 'part_time', annual_income: '$95,000',
    partner_annual_income: '52000', tax_residency: 'resident', has_hecs: true, hecs_balance: '18,200',
  });
  assert.deepStrictEqual(r.errors, {});
  assert.deepStrictEqual(r.cols, { annual_income: 95000, hecs_balance: 18200 });
  assert.deepStrictEqual(r.top, { employment_status: 'full_time', tax_residency: 'resident' });
  assert.deepStrictEqual(r.fp, { partner_employment_status: 'part_time', partner_annual_income: 52000, has_hecs: true, no_income: false });
  const noHecs = fp.validateSection('income_tax', { has_hecs: false, hecs_balance: '999' });
  assert.strictEqual(noHecs.cols.hecs_balance, 0, 'No HECS clears the balance');
  const bad = fp.validateSection('income_tax', { employment_status: 'astronaut', tax_residency: 'mars', has_hecs: 'maybe' });
  assert.ok(bad.errors.employment_status && bad.errors.tax_residency && bad.errors.has_hecs);
});

test('super, debt, insurance and estate validate their own fields only', () => {
  const s = fp.validateSection('super_savings', { super_balance: '64,300', sg_rate: '12%', salary_sacrifice: '0', fhss: false, smsf: 'no', extra: 1 });
  assert.deepStrictEqual(s.errors, {});
  assert.deepStrictEqual(s.cols, { super_balance: 64300 });
  assert.deepStrictEqual(s.fp, { no_super: false, sg_rate: 12, salary_sacrifice: 0, fhss: false, smsf: false });
  assert.ok(fp.validateSection('super_savings', { sg_rate: 45 }).errors.sg_rate);
  assert.ok(fp.validateSection('debt_credit', { housing: 'castle' }).errors.housing);
  assert.deepStrictEqual(fp.validateSection('debt_credit', { housing: 'rent', bnpl: true }).fp, { housing: 'rent', bnpl: true });
  assert.deepStrictEqual(fp.validateSection('insurance', { tpd: false, will: true }).fp, { tpd: false });
  assert.deepStrictEqual(fp.validateSection('estate', { will: true }).fp, { will: true });
  assert.ok(fp.validateSection('risk', {}).errors.section, 'risk is never written here');
  assert.ok(fp.validateSection('nope', {}).errors.section);
});

test('mergeSection keeps other answers and stamps completion', () => {
  const a = fp.mergeSection(null, 'estate', { will: true }, '2026-12-14T00:00:00Z');
  const b = fp.mergeSection(a, 'insurance', { tpd: false }, '2026-12-15T00:00:00Z');
  assert.deepStrictEqual(b, { will: true, tpd: false, completed: { estate: '2026-12-14T00:00:00Z', insurance: '2026-12-15T00:00:00Z' } });
  assert.deepStrictEqual(a.completed, { estate: '2026-12-14T00:00:00Z' }, 'input not mutated');
});

test('readModel counts Done sections, including the risk questionnaire', () => {
  const row = {
    annual_income: '95000', hecs_balance: '18200', super_balance: '64300',
    onboarding_data: { dependants: 2, partner: { name: 'Sam' }, financial_profile: { dependant_ages: [4, 7], has_dependants: true, completed: { dependants: 'x' } } },
  };
  const m = fp.readModel(row, { riskDone: true, riskLabel: 'Growth' });
  assert.deepStrictEqual(fp.SECTIONS.filter((s) => m.done[s]), ['super_savings', 'risk'], 'pressing Save isn’t enough: the date of birth is missing');
  assert.strictEqual(m.total, 7, 'the risk questions are optional');
  assert.strictEqual(m.done.income_tax, false);
  assert.strictEqual(m.values.income_tax.annual_income, 95000, 'BIGINT strings become numbers');
  assert.strictEqual(m.values.income_tax.has_hecs, true, 'a HECS balance implies Yes');
  assert.deepStrictEqual(m.values.dependants, { date_of_birth: null, has_partner: true, has_dependants: true, count: 2, ages: [4, 7] });
  assert.deepStrictEqual(m.partner, { name: 'Sam' });
  assert.strictEqual(m.values.risk.label, 'Growth');
  const empty = fp.readModel(null);
  assert.strictEqual(empty.completedCount, 0);
  assert.strictEqual(empty.partner, null);
});

const od = (financial_profile, over = {}) => ({ onboarding_data: { financial_profile, ...over } });

test('a figure from accounts is shown, not asked for', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const effective = {
    cash_savings: 5000, super_balance: 90000, property_value: 0,
    score_detail: accountDetail({ cashAccounts: [{ balance: 5000 }], superAccounts: [{ balance: 90000 }], debts: [{ kind: 'car', balance: 8000 }, { kind: 'hecs', balance: 15000 }] }),
    score_inputs: { expenses: 4100, expensesSource: 'transactions', willSigned: true },
  };
  const m = fp.readModel({}, { effective, will: { status: 'signed' } });
  assert.deepStrictEqual(m.known, {
    cash_estimate: { value: 5000, from: 'accounts' }, super_balance: { value: 90000, from: 'accounts' }, debt_estimate: { value: 8000, from: 'accounts' },
    hecs_balance: { value: 15000, from: 'accounts' }, monthly_expenses: { value: 4100, from: 'transactions', editable: true }, will: { value: true, from: 'will' },
  });
  assert.deepStrictEqual([m.done.cash_spending, m.done.super_savings], [true, true]);
  assert.deepStrictEqual(m.missing.debt_credit, ['housing']);
  assert.deepStrictEqual(m.missing.estate, ['epoa']);
  assert.ok(!m.missing.income_tax.includes('has_hecs'));
});

test('missing lists follow-up questions only once they apply', () => {
  const debt = (answers) => fp.readModel(od(answers)).missing.debt_credit;
  assert.deepStrictEqual(debt({ housing: 'rent', credit_card: false, bnpl: false, car_loan: false }), []);
  assert.deepStrictEqual(debt({ housing: 'mortgage', credit_card: true, bnpl: false, car_loan: false }), ['home_value', 'home_loan', 'debt_estimate']);
  assert.deepStrictEqual(debt({ housing: 'mortgage', home_value: 900000, home_loan: 500000, credit_card: true, bnpl: false, car_loan: false, debt_estimate: 0 }), []);
  const cover = (over) => fp.readModel(od({}, over)).missing.insurance;
  assert.deepStrictEqual(cover({ employment_status: 'retired' }), [], 'nobody relies on them and they have no wage to protect');
  assert.deepStrictEqual(cover({ employment_status: 'full_time', partner: { name: 'Sam' } }), ['income_protection', 'life_cover']);
});

test('a finished profile gives a full score with no accounts at all', () => {
  const { computeMaalScore } = require('../lib/maal-score');
  const sections = {
    dependants: { date_of_birth: '1990-05-01', has_partner: false, has_dependants: false },
    income_tax: { employment_status: 'full_time', annual_income: '$110,000', has_hecs: false },
    cash_spending: { cash_estimate: '20000', monthly_expenses: '4000' },
    super_savings: { super_balance: '$0', sg_rate: '12' },
    debt_credit: { housing: 'mortgage', home_value: '900000', home_loan: '500000', credit_card: true, bnpl: false, car_loan: false, debt_estimate: '1000' },
    insurance: { income_protection: true, life_cover: false },
    estate: { will: true, epoa: false },
  };
  let row = { onboarding_data: {} };
  for (const [name, input] of Object.entries(sections)) {
    const r = fp.validateSection(name, input);
    assert.deepStrictEqual(r.errors, {}, name);
    row = { ...row, ...r.cols, onboarding_data: { ...row.onboarding_data, ...r.top, financial_profile: fp.mergeSection(row.onboarding_data.financial_profile, name, r.fp, 'now') } };
  }
  const m = fp.readModel({ ...row, age: 36 }, { riskDone: true });
  assert.strictEqual(m.missingCount, 0);
  assert.strictEqual(m.values.super_savings.super_balance, 0, '$0 is kept as an answer');
  const score = computeMaalScore({ ...row, age: 36 });
  assert.deepStrictEqual([score.measured, score.needs], [5, []]);
});

test('partner, loan and cleared figures are checked before saving', () => {
  assert.ok(fp.validateSection('dependants', { has_partner: true, partner_name: ' ' }).errors.partner_name);
  assert.strictEqual(fp.validateSection('dependants', { has_partner: true, partner_name: 'Sam' }).top.partner.name, 'Sam');
  assert.ok(fp.validateSection('dependants', { date_of_birth: '2099-01-01' }).errors.date_of_birth);
  assert.ok(fp.validateSection('debt_credit', { housing: 'mortgage', home_loan: '400000', home_value: '' }).errors.home_value);
  assert.ok(fp.validateSection('debt_credit', { car_loan: true, debt_estimate: '0' }).errors.debt_estimate);
  assert.deepStrictEqual(fp.validateSection('income_tax', { annual_income: '' }).cols, { annual_income: 0 }, 'clearing a figure clears it');
});

test('promptLines only states what the member answered', () => {
  assert.deepStrictEqual(fp.promptLines({}), []);
  const lines = fp.promptLines({
    partner: { name: 'Sam' }, dependants: 2, employment_status: 'full_time',
    financial_profile: { dependant_ages: [4, 7], private_hospital: true, sg_rate: 12, salary_sacrifice: 0, housing: 'rent', credit_card: true, bnpl: false, will: false, tpd: true },
  });
  assert.ok(lines.includes('- Has a partner'));
  assert.ok(lines.includes('- Dependants: 2 (ages 4, 7)'));
  assert.ok(lines.includes('- Employment: employed full time'));
  assert.ok(lines.includes('- Health cover: has private hospital cover'));
  assert.ok(lines.includes('- Housing: rents their home'));
  assert.ok(lines.includes('- Uses a credit card'));
  assert.ok(lines.includes('- Insurance held: TPD'));
  assert.ok(!lines.some((l) => /salary sacrifice|will/i.test(l)), 'zero and No answers are not stated as held');
});
test('promptLines adds the questionnaire risk profile band, never a stale or invalid one', () => {
  assert.ok(fp.promptLines({ risk_profile: { profile: 'growth', answers: {} } }).some((l) => /Risk profile .*: Growth$/.test(l)));
  assert.deepStrictEqual(fp.promptLines({ risk_profile: { profile: 'yolo' } }), []);
  assert.deepStrictEqual(fp.promptLines({ risk_profile: 'growth' }), []);
});
test('a figure applied from a Vault document replaces the typed estimate', () => {
  const stored = { cash_estimate: 5000, home_value: 700000, housing: 'rent' };
  assert.deepStrictEqual(fp.replaceEstimates(stored, { cash_savings: 8200 }), { cash_estimate: null, home_value: 700000, housing: 'rent' });
  assert.strictEqual(fp.replaceEstimates(stored, { monthly_expenses: 3000 }), null);
  assert.strictEqual(fp.replaceEstimates(undefined, { cash_savings: 8200 }), null);
});
test('spending from a budget or transactions can still be corrected', () => {
  const known = (score_inputs) => fp.knownElsewhere({ score_inputs }, null).monthly_expenses;
  assert.deepStrictEqual(known({ expenses: 3000, expensesSource: 'budget' }), { value: 3000, from: 'budget', editable: true });
  assert.deepStrictEqual(known({ expenses: 3000, expensesSource: 'transactions' }), { value: 3000, from: 'transactions', editable: true });
  assert.strictEqual(known({ expenses: 3000, expensesSource: 'stated' }), undefined);
});
test('a card account doesn’t hide a typed car loan', () => {
  const { accountDetail, profileFacts } = require('../lib/score-inputs');
  const answers = { housing: 'rent', credit_card: true, bnpl: false, car_loan: true, debt_estimate: 25000 };
  const withDebts = (debts, over = {}) => ({ ...od({ ...answers, ...over }), score_detail: accountDetail({ debts }) });
  const card = withDebts([{ kind: 'credit_card', balance: 200 }]);
  assert.strictEqual(profileFacts(card).debt, 25000);
  assert.strictEqual(fp.knownElsewhere(card, null).debt_estimate, undefined, 'the questions stay open to edit');
  const both = withDebts([{ kind: 'credit_card', balance: 200 }, { kind: 'car', balance: 24000 }]);
  assert.strictEqual(profileFacts(both).debt, 24200);
  assert.strictEqual(fp.knownElsewhere(both, null).debt_estimate.value, 24200);
});
test('an investment property is added to the typed home, with each loan counted once', () => {
  const { accountDetail, profileFacts } = require('../lib/score-inputs');
  const answers = { housing: 'mortgage', home_value: 900000, home_loan: 600000 };
  const withProperty = (p) => ({ ...od(answers), property_value: p.value, score_detail: accountDetail({ properties: [p] }) });
  const rental = profileFacts(withProperty({ property_type: 'investment', value: 500000, mortgage_balance: 300000 }));
  assert.deepStrictEqual([rental.property, rental.homeLoan], [1400000, 900000]);
  assert.strictEqual(fp.knownElsewhere(withProperty({ property_type: 'investment', value: 500000 }), null).home_value, undefined);
  const home = profileFacts(withProperty({ property_type: 'ppor', value: 950000, mortgage_balance: 580000 }));
  assert.deepStrictEqual([home.property, home.homeLoan], [950000, 580000]);
});
test('rent on a home, and a loan recorded beside an investment, are counted once', () => {
  const { accountDetail, profileFacts } = require('../lib/score-inputs');
  const answers = { housing: 'mortgage', home_value: 900000, home_loan: 600000 };
  const facts = (accounts, value) => profileFacts({ ...od(answers), property_value: value, score_detail: accountDetail(accounts) });
  const room = facts({ properties: [{ property_type: 'ppor', value: 900000, mortgage_balance: 600000, rental_income: 10000 }] }, 900000);
  assert.deepStrictEqual([room.property, room.homeLoan], [900000, 600000]);
  const beside = facts({ properties: [{ property_type: 'investment', value: 500000 }], debts: [{ kind: 'mortgage', balance: 300000 }] }, 500000);
  assert.deepStrictEqual([beside.property, beside.homeLoan], [1400000, 600000]);
});
test('a card account alone leaves car loan and buy now, pay later open', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const row = (answers, debts) => ({ ...od({ housing: 'rent', ...answers }), score_detail: accountDetail({ debts }) });
  const missing = (r) => fp.readModel(r, { effective: r }).missing.debt_credit;
  const card = [{ kind: 'credit_card', balance: 200 }];
  assert.deepStrictEqual(missing(row({}, card)), ['bnpl', 'car_loan']);
  assert.deepStrictEqual(missing(row({ bnpl: false, car_loan: false }, card)), []);
  assert.deepStrictEqual(missing(row({}, [...card, { kind: 'car', balance: 9000 }])), []);
});
test('a $0 home value replaces an older figure', () => {
  assert.strictEqual(fp.validateSection('debt_credit', { housing: 'own_outright', home_value: '0' }).cols.property_value, 0);
});
test('"No" to every debt clears an older figure, and a newer Vault figure reopens it', () => {
  const { profileFacts } = require('../lib/score-inputs');
  const no = { credit_card: false, bnpl: false, car_loan: false };
  assert.strictEqual(profileFacts({ total_debt: '20000', ...od(no) }).debt, 0);
  assert.strictEqual(fp.validateSection('debt_credit', no).cols.total_debt, 0);
  assert.deepStrictEqual(fp.replaceEstimates(no, { total_debt: 7000 }), { credit_card: null, bnpl: null, car_loan: null });
});
test('$0 income and cleared answers are kept', () => {
  const r = fp.validateSection('income_tax', { employment_status: 'unemployed', annual_income: '$0' });
  const m = fp.readModel({ ...r.cols, onboarding_data: { ...r.top, financial_profile: { ...r.fp, credit_card: true, debt_estimate: 3000 } } });
  assert.strictEqual(m.values.income_tax.annual_income, 0);
  assert.ok(!m.missing.income_tax.includes('annual_income'));
  assert.strictEqual(fp.validateSection('dependants', { date_of_birth: '' }).top.date_of_birth, null);
  assert.strictEqual(fp.validateSection('cash_spending', { cash_estimate: '' }).cols.cash_savings, 0);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
