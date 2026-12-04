'use strict';
// Deterministic tests for shared/private-health.mjs: the one Medicare levy
// surcharge (MLS) engine shared by the server score engine and the client Tax
// page, plus the Lifetime Health Cover (LHC) loading and the premium
// comparison (HEL-211).
//
// Expected figures come from the ATO MLS thresholds page (updated 22 June
// 2026) and privatehealth.gov.au's LHC page, both read on 4 December 2026.

const assert = require('assert');
const { getConstants, CONSTANT_SETS } = require('../lib/au-constants');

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

(async () => {
  const ph = await import('../shared/private-health.mjs');
  const fy27 = CONSTANT_SETS['2026-27'];
  const fy26 = CONSTANT_SETS['2025-26'];

  console.log('\nMLS — singles (2026-27)');

  test('at the base threshold ($105,000) no surcharge applies', () => {
    const r = ph.computeMls({ income: 105000 }, fy27);
    assert.strictEqual(r.tier, 0);
    assert.strictEqual(r.rate, 0);
    assert.strictEqual(r.surcharge, 0);
    assert.strictEqual(r.threshold, 105000);
  });

  test('$1 over the base threshold is tier 1 at 1% of the whole income', () => {
    const r = ph.computeMls({ income: 105001 }, fy27);
    assert.strictEqual(r.tier, 1);
    assert.strictEqual(r.rate, 0.01);
    assert.strictEqual(r.surcharge, 1050.01);
  });

  test("ATO worked example: Tom, $117,000 income for MLS purposes, pays $1,170", () => {
    assert.strictEqual(ph.computeMls({ income: 117000 }, fy27).surcharge, 1170);
  });

  test('tier boundaries: $123,000 is tier 1, $123,001 tier 2, $164,001 tier 3', () => {
    assert.strictEqual(ph.computeMls({ income: 123000 }, fy27).tier, 1);
    const t2 = ph.computeMls({ income: 123001 }, fy27);
    assert.strictEqual(t2.tier, 2);
    assert.strictEqual(t2.rate, 0.0125);
    assert.strictEqual(ph.computeMls({ income: 164000 }, fy27).tier, 2);
    const t3 = ph.computeMls({ income: 164001 }, fy27);
    assert.strictEqual(t3.tier, 3);
    assert.strictEqual(t3.rate, 0.015);
    assert.strictEqual(ph.computeMls({ income: 200000 }, fy27).surcharge, 3000);
  });

  test('hospital cover removes the surcharge but still reports the tier', () => {
    const r = ph.computeMls({ income: 150000, hasHospitalCover: true }, fy27);
    assert.strictEqual(r.surcharge, 0);
    assert.strictEqual(r.tier, 2);
  });

  test('bad or negative income is treated as 0', () => {
    assert.strictEqual(ph.computeMls({ income: -5 }, fy27).surcharge, 0);
    assert.strictEqual(ph.computeMls({ income: 'abc' }, fy27).surcharge, 0);
    // BIGINT columns arrive as strings: "150000" must not string-concatenate.
    assert.strictEqual(ph.computeMls({ income: '150000' }, fy27).surcharge, 1875);
  });

  console.log('\nMLS — 2025-26 thresholds');

  test('2025-26 singles base threshold is $101,000', () => {
    assert.strictEqual(ph.computeMls({ income: 101000 }, fy26).surcharge, 0);
    assert.strictEqual(ph.computeMls({ income: 101001 }, fy26).tier, 1);
    assert.strictEqual(ph.computeMls({ income: 158001 }, fy26).tier, 3);
  });

  test('2025-26 family base threshold is $202,000', () => {
    assert.strictEqual(ph.computeMls({ income: 100000, partnerIncome: 102000, family: true }, fy26).tier, 0);
    assert.strictEqual(ph.computeMls({ income: 100000, partnerIncome: 102001, family: true }, fy26).tier, 1);
  });

  console.log('\nMLS — families (2026-27)');

  test('family tier is set by combined income; surcharge is on own income only', () => {
    // Combined $220,000 → family tier 1 (1%). Own income $120,000 → $1,200.
    const r = ph.computeMls({ income: 120000, partnerIncome: 100000, family: true }, fy27);
    assert.strictEqual(r.incomeForTier, 220000);
    assert.strictEqual(r.tier, 1);
    assert.strictEqual(r.surcharge, 1200);
  });

  test('a couple at exactly $210,000 combined pays nothing', () => {
    const r = ph.computeMls({ income: 140000, partnerIncome: 70000, family: true }, fy27);
    assert.strictEqual(r.tier, 0);
    assert.strictEqual(r.surcharge, 0);
  });

  test('a single earner on $150,000 pays as a single but not as a family', () => {
    assert.strictEqual(ph.computeMls({ income: 150000 }, fy27).surcharge, 1875);
    assert.strictEqual(ph.computeMls({ income: 150000, family: true, dependentChildren: 1 }, fy27).surcharge, 0);
  });

  test('the first dependent child does not lift the threshold; each later child adds $1,500', () => {
    const tiers = (n) => ph.mlsTiersFor(fy27, { family: true, dependentChildren: n }).map((t) => t.upTo);
    assert.deepStrictEqual(tiers(0), [210000, 246000, 328000, Infinity]);
    assert.deepStrictEqual(tiers(1), [210000, 246000, 328000, Infinity]);
    assert.deepStrictEqual(tiers(2), [211500, 247500, 329500, Infinity]);
    assert.deepStrictEqual(tiers(3), [213000, 249000, 331000, Infinity]);
  });

  test('with three children, $212,000 combined is still the base tier', () => {
    const r = ph.computeMls({ income: 112000, partnerIncome: 100000, family: true, dependentChildren: 3 }, fy27);
    assert.strictEqual(r.threshold, 213000);
    assert.strictEqual(r.surcharge, 0);
  });

  test('partner income is ignored for singles', () => {
    assert.strictEqual(ph.computeMls({ income: 100000, partnerIncome: 90000 }, fy27).surcharge, 0);
  });

  test('family thresholds are exactly double the singles thresholds in every FY', () => {
    for (const set of Object.values(CONSTANT_SETS)) {
      const singles = set.mlsSinglesTiers.map((t) => t.upTo);
      const family = set.privateHealth.mlsFamilyTiers.map((t) => (t.upTo === null ? Infinity : t.upTo));
      assert.deepStrictEqual(family, singles.map((v) => v * 2), set.fy);
      assert.deepStrictEqual(
        set.privateHealth.mlsFamilyTiers.map((t) => t.rate),
        set.mlsSinglesTiers.map((t) => t.rate),
        set.fy,
      );
    }
  });

  console.log('\nLifetime Health Cover loading');

  test('no loading at 30 or younger', () => {
    assert.strictEqual(ph.lhcLoadingRate(25, fy27), 0);
    assert.strictEqual(ph.lhcLoadingRate(30, fy27), 0);
  });

  test('2% per year over 30 (privatehealth.gov.au examples: 41 → 22%, 39 → 18%, 36 → 12%)', () => {
    assert.strictEqual(ph.lhcLoadingRate(31, fy27), 0.02);
    assert.strictEqual(ph.lhcLoadingRate(36, fy27), 0.12);
    assert.strictEqual(ph.lhcLoadingRate(39, fy27), 0.18);
    assert.strictEqual(ph.lhcLoadingRate(41, fy27), 0.22);
  });

  test('capped at 70% from age 65', () => {
    assert.strictEqual(ph.lhcLoadingRate(64, fy27), 0.68);
    assert.strictEqual(ph.lhcLoadingRate(65, fy27), 0.7);
    assert.strictEqual(ph.lhcLoadingRate(90, fy27), 0.7);
  });

  test('fractional ages use whole years', () => {
    assert.strictEqual(ph.lhcLoadingRate(35.9, fy27), 0.1);
  });

  console.log('\nComparison (no winner, just both numbers)');

  test('no cover: MLS this FY beside the premium with LHC loading', () => {
    const r = ph.compareMlsWithPremium({ income: 130000, age: 40, annualPremium: 1500 }, fy27);
    assert.strictEqual(r.mls.surcharge, 1625); // 130,000 × 1.25%
    assert.strictEqual(r.mlsWithoutCover, 1625);
    assert.strictEqual(r.loadingRate, 0.2);
    assert.strictEqual(r.loadingAmount, 300);
    assert.strictEqual(r.premiumWithLoading, 1800);
    assert.strictEqual(r.loadingRemovedAfterYears, 10);
    assert.ok(!('cheaper' in r) && !('winner' in r) && !('recommendation' in r));
  });

  test('already covered: no MLS payable and no new loading, but the avoided MLS is shown', () => {
    const r = ph.compareMlsWithPremium({ income: 130000, age: 40, annualPremium: 1500, hasHospitalCover: true }, fy27);
    assert.strictEqual(r.mls.surcharge, 0);
    assert.strictEqual(r.mlsWithoutCover, 1625);
    assert.strictEqual(r.loadingRate, 0);
    assert.strictEqual(r.premiumWithLoading, 1500);
  });

  test('premium rounds to cents and never goes negative', () => {
    const r = ph.compareMlsWithPremium({ income: 90000, age: 33, annualPremium: 1234.567 }, fy27);
    assert.strictEqual(r.basePremium, 1234.57);
    assert.strictEqual(r.loadingAmount, 74.07); // 6% of 1,234.57
    assert.strictEqual(ph.compareMlsWithPremium({ income: 90000, age: 33, annualPremium: -10 }, fy27).premiumWithLoading, 0);
  });

  console.log('\nOne engine: server score engine uses the shared maths');

  test('lib/score-engine.js mlsSurcharge returns the constants-driven rate', () => {
    const { mlsSurcharge } = require('../lib/score-engine');
    const current = getConstants();
    const base = current.mlsSinglesTiers[0].upTo;
    assert.strictEqual(mlsSurcharge(base), 0);
    assert.strictEqual(mlsSurcharge(base + 1), current.mlsSinglesTiers[1].rate);
    assert.strictEqual(mlsSurcharge(10_000_000), 0.015);
  });

  test('the old hard-coded MLS table is gone from the score engine', () => {
    const src = require('fs').readFileSync(require.resolve('../lib/score-engine'), 'utf8');
    assert.ok(!/MLS_THRESHOLDS/.test(src), 'MLS_THRESHOLDS still defined');
    assert.ok(!/income > 105000/.test(src), 'hard-coded 105000 MLS check still present');
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
