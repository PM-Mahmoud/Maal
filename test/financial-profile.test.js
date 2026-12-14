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
  assert.ok(fp.validateSection('dependants', {}).errors.has_dependants);
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 0 }).errors.count);
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 1, ages: '4, 7' }).errors.ages);
  assert.ok(fp.validateSection('dependants', { has_dependants: true, count: 2, ages: '4, x' }).errors.ages);
});

test('income and tax map to columns, existing keys and the new object', () => {
  const r = fp.validateSection('income_tax', {
    employment_status: 'full_time', partner_employment_status: 'part_time', annual_income: '$95,000',
    partner_annual_income: '52000', tax_residency: 'resident', private_hospital: true, has_hecs: true, hecs_balance: '18,200',
  });
  assert.deepStrictEqual(r.errors, {});
  assert.deepStrictEqual(r.cols, { annual_income: 95000, hecs_balance: 18200 });
  assert.deepStrictEqual(r.top, { employment_status: 'full_time', tax_residency: 'resident' });
  assert.deepStrictEqual(r.fp, { partner_employment_status: 'part_time', partner_annual_income: 52000, private_hospital: true, has_hecs: true });
  const noHecs = fp.validateSection('income_tax', { has_hecs: false, hecs_balance: '999' });
  assert.strictEqual(noHecs.cols.hecs_balance, 0, 'No HECS clears the balance');
  const bad = fp.validateSection('income_tax', { employment_status: 'astronaut', tax_residency: 'mars', private_hospital: 'maybe' });
  assert.ok(bad.errors.employment_status && bad.errors.tax_residency && bad.errors.private_hospital);
});

test('super, debt, insurance and estate validate their own fields only', () => {
  const s = fp.validateSection('super_savings', { super_balance: '64,300', sg_rate: '12%', salary_sacrifice: '0', fhss: false, smsf: 'no', extra: 1 });
  assert.deepStrictEqual(s.errors, {});
  assert.deepStrictEqual(s.cols, { super_balance: 64300 });
  assert.deepStrictEqual(s.fp, { sg_rate: 12, salary_sacrifice: 0, fhss: false, smsf: false });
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
  assert.strictEqual(m.completedCount, 2);
  assert.strictEqual(m.total, 7);
  assert.strictEqual(m.done.income_tax, false);
  assert.strictEqual(m.values.income_tax.annual_income, 95000, 'BIGINT strings become numbers');
  assert.strictEqual(m.values.income_tax.has_hecs, true, 'a HECS balance implies Yes');
  assert.deepStrictEqual(m.values.dependants, { has_dependants: true, count: 2, ages: [4, 7] });
  assert.deepStrictEqual(m.partner, { name: 'Sam' });
  assert.strictEqual(m.values.risk.label, 'Growth');
  const empty = fp.readModel(null);
  assert.strictEqual(empty.completedCount, 0);
  assert.strictEqual(empty.partner, null);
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

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
