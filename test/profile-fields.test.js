'use strict';
// shared/profile-fields.mjs: the questions the Financial profile shows, against
// what lib/financial-profile.js says is still open. A question the server waits
// for but no screen asks could never be answered.
const assert = require('node:assert/strict');
const test = require('node:test');
const { readModel, validateSection, mergeSection } = require('../lib/financial-profile');

const load = () => import('../shared/profile-fields.mjs');
const context = (model, extra = {}) => ({ known: model.known, partner: model.partner && model.partner.name, selfEmployed: false, sgPercent: 12, ...extra });

test('every open question has a field, and answering the flow leaves nothing open', async () => {
  const { askedFields, bodyFor } = await load();
  const answers = {
    date_of_birth: '14/03/1992', has_partner: true, partner_name: 'Sam', has_dependants: true, count: '2', employment_status: 'full_time',
    annual_income: '$95,000', partner_annual_income: '$0', has_hecs: true, hecs_balance: '$18,200', cash_estimate: '$12,000', monthly_expenses: '$3,500',
    super_balance: '$0', housing: 'mortgage', home_value: '$800,000', home_loan: '$480,000', credit_card: true, bnpl: false, car_loan: false,
    debt_estimate: '$3,000', income_protection: false, life_cover: true, will: false, epoa: false,
  };
  let row = { onboarding_data: {} };
  // The server's age comes from the date of birth (services/financial-health.js).
  const model = () => readModel(row, { riskDone: true, effective: { ...row, age: row.onboarding_data.date_of_birth ? 34 : null } });
  for (const section of model().sections.filter((s) => s !== 'risk')) {
    const now = model();
    const draft = { ...now.values[section], ...answers };
    const fields = askedFields(section, draft, context(now), now.missing[section]);
    const keys = fields.map((f) => f.key);
    for (const key of now.missing[section]) assert.ok(keys.includes(key), `${section}.${key} is open but never asked`);
    const { cols, top, fp, errors } = validateSection(section, bodyFor(section, draft, context(now), fields));
    assert.deepEqual(errors, {}, section);
    row = { ...row, ...cols, onboarding_data: { ...row.onboarding_data, ...top, financial_profile: mergeSection(row.onboarding_data.financial_profile, section, fp, 'now') } };
    assert.deepEqual(model().missing[section], [], `${section} is finished`);
  }
  assert.equal(model().missingCount, 0);
  assert.equal(row.onboarding_data.date_of_birth, '1992-03-14');
});

test('figures from accounts are shown, not asked, and never sent', async () => {
  const { askedFields, bodyFor, visibleFields } = await load();
  const ctx = { known: { debt_estimate: { value: 3200, from: 'accounts' }, hecs_balance: { value: 18200, from: 'accounts' } }, partner: null, selfEmployed: false, sgPercent: 12 };
  const draft = { housing: 'rent', credit_card: null };
  const debts = visibleFields('debt_credit', draft, ctx);
  assert.deepEqual(debts.map((f) => [f.key, f.known]), [['housing', false], ['debt_estimate', true]]);
  assert.deepEqual(bodyFor('debt_credit', draft, ctx, debts), { housing: 'rent' });
  assert.ok(!visibleFields('income_tax', {}, ctx).some((f) => f.key === 'has_hecs'));
  assert.deepEqual(askedFields('debt_credit', draft, ctx, ['housing', 'debt_estimate']).map((f) => f.key), ['housing']);
});

test('a budget or a few weeks of transactions can be replaced by a typed figure', async () => {
  const { visibleFields } = await load();
  const known = (from, editable) => visibleFields('cash_spending', {}, { known: { monthly_expenses: { value: 3000, from, editable } } }).find((f) => f.key === 'monthly_expenses').known;
  assert.equal(known('budget', true), false);
  assert.equal(known('transactions', true), false);
  assert.equal(known('transactions'), true);
});

test('answers the server checks together are sent together, and hidden ones are left out', async () => {
  const { askedFields, bodyFor } = await load();
  const ctx = { known: {}, partner: null };
  const draft = { has_dependants: true, count: '3', ages: '4, 7', date_of_birth: '' };
  const asked = askedFields('dependants', draft, ctx, ['count']);
  assert.deepEqual(asked.map((f) => f.key), ['count']);
  assert.deepEqual(bodyFor('dependants', draft, ctx, asked), { has_dependants: true, count: '3', ages: '4, 7' });
  const none = { ...draft, has_dependants: false };
  assert.deepEqual(bodyFor('dependants', none, ctx, askedFields('dependants', none, ctx, ['has_dependants'])), { has_dependants: false });
});

test('the welcome questions save to the Financial profile, so Financial health does not ask them again', async () => {
  const { WELCOME_STEPS, askedFields, bodyFor } = await load();
  const answers = {
    date_of_birth: '14/03/1992', has_dependants: true, count: '2', employment_status: 'full_time', annual_income: '$95,000',
    housing: 'mortgage', home_value: '$800,000', home_loan: '$480,000', cash_estimate: '$12,000', monthly_expenses: '$3,500', super_balance: '$60,000',
  };
  let row = { onboarding_data: {} };
  const model = () => readModel(row, { effective: { ...row, age: row.onboarding_data.date_of_birth ? 34 : null } });
  const asked = [];
  for (const { section, ask } of Object.values(WELCOME_STEPS).flat()) {
    const now = model();
    for (const key of ask) assert.ok(now.missing[section].includes(key), `${section}.${key} is a question the score needs`);
    const draft = { ...now.values[section], ...answers };
    const fields = askedFields(section, draft, context(now), ask);
    asked.push(...fields.map((f) => f.key));
    const { cols, top, fp, errors } = validateSection(section, bodyFor(section, draft, context(now), fields));
    assert.deepEqual(errors, {}, section);
    row = { ...row, ...cols, onboarding_data: { ...row.onboarding_data, ...top, financial_profile: mergeSection(row.onboarding_data.financial_profile, section, fp, 'now') } };
  }
  assert.deepEqual(asked.sort(), Object.keys(answers).sort());
  const left = Object.values(model().missing).flat();
  for (const key of asked) assert.ok(!left.includes(key), `${key} would be asked twice`);
});

test('a welcome question left blank stays open in Financial health', async () => {
  const { askedFields, bodyFor } = await load();
  const now = readModel({ onboarding_data: {} }, { effective: {} });
  const draft = { ...now.values.income_tax, employment_status: 'full_time' };
  const { cols, top, fp } = validateSection('income_tax', bodyFor('income_tax', draft, context(now), askedFields('income_tax', draft, context(now), ['employment_status', 'annual_income'])));
  const row = { ...cols, onboarding_data: { ...top, financial_profile: mergeSection({}, 'income_tax', fp, 'now') } };
  const after = readModel(row, { effective: row });
  assert.equal(after.values.income_tax.employment_status, 'full_time');
  assert.ok(after.missing.income_tax.includes('annual_income'));
});
