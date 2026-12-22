'use strict';

// test/maal-score.test.js
// Deterministic tests for lib/maal-score.js computeMaalScore(), including a
// parity/contract test locking in the field mapping between
// db/assets.js getAssetSummary() output and computeMaalScore()'s expected
// profile shape. This is what protects the Maal Score during the Phase 3
// dashboard-aggregation refactor (see the assets-liabilities plan) — if a
// future caller maps assetSummary.investmentsTotal to the wrong profile
// field, this test catches it.

const assert = require('assert');
const { computeMaalScore, pointsFrom } = require('../lib/maal-score');
const { summarizeAssets } = require('../db/assets');
const { accountDetail } = require('../lib/score-inputs');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${e.message}`);
    failed++;
  }
}

const EMPTY_PARTS = { credit_card: false, bnpl: false, car_loan: false };
// The least a member needs for a score: liquidity, debt and super.
const MINIMUM = {
  age: 40, annual_income: 120000, monthly_expenses: 4000, cash_savings: 12000, super_balance: 100000,
  onboarding_data: { employment_status: 'full_time', financial_profile: { ...EMPTY_PARTS } },
};
const pillar = (r, key) => r.pillars.find((x) => x.key === key);

// ─── computeMaalScore sanity checks ───
console.log('\ncomputeMaalScore');

test('no data gives no score and says what to add', () => {
  const r = computeMaalScore(null);
  assert.strictEqual(r.hasData, false);
  assert.strictEqual(r.score, null);
  assert.strictEqual(r.band, null);
  assert.strictEqual(r.started, false);
  assert.strictEqual(r.pillars.length, 5);
  assert.ok(r.pillars.every((p) => p.score === null && p.share === 0));
  assert.deepStrictEqual(r.needs.map((n) => n.key), ['savings', 'debt', 'super', 'wealth', 'protection']);
  assert.ok(r.needs.every((n) => n.add.length));
});

test('finishing set-up or answering unrelated questions earns nothing', () => {
  const r = computeMaalScore({ completed_onboarding: true, retirement_age: 67, has_private_health: true });
  assert.strictEqual(r.score, null);
  assert.strictEqual(computeMaalScore({ ...MINIMUM, completed_onboarding: true, retirement_age: 60, has_private_health: true }).score, computeMaalScore(MINIMUM).score);
});

test('a score needs liquidity, debt and one other part', () => {
  const full = computeMaalScore(MINIMUM);
  assert.strictEqual(full.hasData, true);
  assert.strictEqual(full.measured, 4);
  assert.strictEqual(full.total, 5);
  assert.strictEqual(pillar(full, 'protection').score, null);
  const noExpenses = computeMaalScore({ ...MINIMUM, monthly_expenses: 0 });
  assert.strictEqual(noExpenses.score, null);
  assert.strictEqual(noExpenses.started, true);
  assert.ok(noExpenses.needs.some((n) => n.key === 'savings'));
  assert.strictEqual(computeMaalScore({ ...MINIMUM, onboarding_data: {} }).score, null, 'debt must be confirmed, not assumed');
});

test('the shares of the parts that count add up to 1', () => {
  const r = computeMaalScore(MINIMUM);
  assert.ok(Math.abs(r.pillars.reduce((a, p) => a + p.share, 0) - 1) < 0.001);
});

test('every pillar exposes the rule, inputs, threshold, and outcome behind its score', () => {
  const result = computeMaalScore(MINIMUM);
  assert.strictEqual(result.methodology_version, 'maal-health-rules-v2');
  assert.strictEqual(result.rules.length, 5);
  const savings = result.rules.find((rule) => rule.key === 'savings');
  assert.strictEqual(savings.inputs.cash_savings, 12000);
  assert.strictEqual(savings.inputs.monthly_expenses, 4000);
  assert.strictEqual(savings.observed.value, 3);
  assert.deepStrictEqual(savings.target, { operator: '>=', value: 6, unit: 'months' });
  assert.strictEqual(pillar(result, 'savings').score, 80);
  assert.strictEqual(savings.status, 'attention');
  assert.match(savings.explanation, /3 months/);
  assert.ok(result.rules.every((rule) => rule.formula && rule.pillar_weight > 0));
});

test('rules identify missing inputs and never fill them in', () => {
  const result = computeMaalScore({ cash_savings: 5000 });
  const savings = result.rules.find((rule) => rule.key === 'savings');
  assert.strictEqual(savings.status, 'needs_data');
  assert.strictEqual(savings.inputs.monthly_expenses, null);
  for (const key of ['super', 'debt', 'wealth', 'protection']) assert.strictEqual(result.rules.find((rule) => rule.key === key).status, 'needs_data');
});

test('higher assets with the same income never produce a lower score', () => {
  const richer = { ...MINIMUM, super_balance: 300000, investment_portfolio: 200000 };
  assert.ok(computeMaalScore(richer).score >= computeMaalScore(MINIMUM).score);
});

test('more debt at the same income never produces a higher score', () => {
  const borrows = { ...MINIMUM.onboarding_data, financial_profile: { ...EMPTY_PARTS, credit_card: true } };
  const r = computeMaalScore({ ...MINIMUM, total_debt: 80000, onboarding_data: borrows });
  assert.ok(r.score < computeMaalScore(MINIMUM).score);
});

test('pointsFrom shows what a real change is worth', () => {
  const cash = pointsFrom(MINIMUM, { cash: 24000 });
  assert.strictEqual(cash, computeMaalScore({ ...MINIMUM, cash_savings: 24000 }).score - computeMaalScore(MINIMUM).score);
  assert.ok(cash > 0);
  assert.strictEqual(pointsFrom({}, { cash: 24000 }), null);
});

// ─── parity: flat profile vs. asset-summary-derived profile ───
console.log('\nparity: flat columns vs. granular asset tables');

test('identical underlying values via flat columns vs. via getAssetSummary() produce identical scores', () => {
  // "Old way" — hand-typed flat profile, exactly as user_profiles rows look today.
  const flatProfile = {
    annual_income: 95000,
    super_balance: 150000,
    investment_portfolio: 42000,
    property_value: 620000,
    hecs_balance: 18000,
    total_debt: 7000,
    years_in_practice: 8,
    insurance_cover: 'full',
    has_private_health: true,
    retirement_age: 65,
    completed_onboarding: true,
  };

  // "New way" — same underlying values, but sourced through the granular
  // tables and summarizeAssets(), the way Phase 3's caller code will build
  // the profile object it passes to computeMaalScore().
  const assetSummary = summarizeAssets({
    superAccounts: [{ balance: '150000' }],
    investments: [{ value: '42000' }],
    properties: [{ value: '620000', mortgage_balance: '0' }],
    debts: [{ balance: '7000' }],
  });

  const derivedProfile = {
    annual_income: flatProfile.annual_income,
    super_balance: assetSummary.superTotal,
    investment_portfolio: assetSummary.investmentsTotal,
    property_value: assetSummary.propertyTotal,
    total_debt: assetSummary.debtsTotal,
    hecs_balance: flatProfile.hecs_balance, // HECS stays a flat column — explicit decision, see the plan
    years_in_practice: flatProfile.years_in_practice,
    insurance_cover: flatProfile.insurance_cover,
    has_private_health: flatProfile.has_private_health,
    retirement_age: flatProfile.retirement_age,
    completed_onboarding: flatProfile.completed_onboarding,
  };

  const scoreOld = computeMaalScore(flatProfile);
  const scoreNew = computeMaalScore(derivedProfile);
  assert.deepStrictEqual(scoreNew, scoreOld);
});

test('parity holds with multiple rows per type too (e.g. two properties, two debts)', () => {
  const flatProfile = {
    annual_income: 120000,
    super_balance: 90000,
    investment_portfolio: 15000,
    property_value: 950000, // two properties combined
    hecs_balance: 0,
    total_debt: 45000, // two debts combined
  };

  const assetSummary = summarizeAssets({
    superAccounts: [{ balance: '90000' }],
    investments: [{ value: '15000' }],
    properties: [{ value: '600000' }, { value: '350000' }],
    debts: [{ balance: '30000' }, { balance: '15000' }],
  });

  const derivedProfile = {
    annual_income: flatProfile.annual_income,
    super_balance: assetSummary.superTotal,
    investment_portfolio: assetSummary.investmentsTotal,
    property_value: assetSummary.propertyTotal,
    total_debt: assetSummary.debtsTotal,
    hecs_balance: flatProfile.hecs_balance,
  };

  assert.deepStrictEqual(computeMaalScore(derivedProfile), computeMaalScore(flatProfile));
});

// ─── The score must respond to what the user actually enters ─────────────────
// Regression origin: users reported that editing their profile never moved the
// score, because some inputs were never read.
console.log('\nprofile inputs actually move the score');

const { mergeAssetSummaryIntoProfile } = require('../db/assets');

test('more cash, or lower expenses, raises liquidity', () => {
  const liquidity = (over) => pillar(computeMaalScore({ ...MINIMUM, ...over }), 'savings').score;
  assert.ok(liquidity({ cash_savings: 20000 }) > liquidity({}));
  assert.ok(liquidity({ monthly_expenses: 9000 }) < liquidity({}));
});

test('income recorded only in the incomes table reaches the score', () => {
  const merged = mergeAssetSummaryIntoProfile({ ...MINIMUM, annual_income: 0 }, summarizeAssets({
    incomes: [{ annual_amount: '150000' }], cashAccounts: [{ balance: '12000' }], superAccounts: [{ balance: '100000' }],
  }));
  assert.strictEqual(merged.annual_income, 150000, 'income must be merged, not dropped');
  assert.strictEqual(computeMaalScore(merged).hasData, true);
});

test('flat annual_income still wins when no income rows exist (no regression)', () => {
  const merged = mergeAssetSummaryIntoProfile({ annual_income: 90000 }, summarizeAssets({}));
  assert.strictEqual(merged.annual_income, 90000);
});

test('the same home loan scores the same on the property or added as a debt', () => {
  const summary = (properties, debts) => {
    const rows = { properties, debts, cashAccounts: [{ balance: '12000' }], superAccounts: [{ balance: '100000' }] };
    // db/assets.js adds score_detail when it reads the rows.
    return { ...mergeAssetSummaryIntoProfile(MINIMUM, summarizeAssets(rows)), score_detail: accountDetail(rows) };
  };
  const onProperty = computeMaalScore(summary([{ value: '800000', mortgage_balance: '400000' }], []));
  const asDebt = computeMaalScore(summary([{ value: '800000', mortgage_balance: '0' }], [{ kind: 'mortgage', balance: '400000' }]));
  assert.ok(pillar(onProperty, 'debt').score > 0);
  assert.strictEqual(asDebt.score, onProperty.score);
  assert.deepStrictEqual(asDebt.pillars.map((p) => p.score), onProperty.pillars.map((p) => p.score));
});

test('age comes from the date of birth or the chosen age band, and is never guessed', () => {
  const at = (over) => computeMaalScore({ ...MINIMUM, age: undefined, super_balance: 60000, ...over });
  const fp = MINIMUM.onboarding_data;
  assert.ok(pillar(at({ onboarding_data: { ...fp, age_band: 'under-30' } }), 'super').score > pillar(at({ onboarding_data: { ...fp, age_band: '60+' } }), 'super').score);
  assert.ok(pillar(at({ age: 27 }), 'super').score > pillar(at({ age: 62 }), 'super').score);
  assert.strictEqual(pillar(at({ years_in_practice: 8 }), 'super').score, null);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
