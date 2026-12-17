// GENERATED from shared/private-health.mjs by scripts/build-shared-cjs.js. Do not edit:
// change the .mjs file and run `node scripts/build-shared-cjs.js`.
'use strict';
/**
 * Medicare levy surcharge (MLS) and Lifetime Health Cover (LHC) loading —
 * shared pure maths.
 *
 * SINGLE SOURCE OF TRUTH for the MLS: the score (lib/score-engine.js), the
 * forecast (lib/forecast-engine.js) and the client (client/src/lib/au-constants.ts)
 * all call these functions, so they can never disagree again. Every figure comes from a
 * FY constant set (shared/au-constants.json → getConstants()); nothing is
 * hard-coded here. Covered by test/private-health.test.js.
 *
 * ESM (.mjs) so Vite bundles it natively. Production runs Node 20.11, which
 * cannot require() an ES module, so the CommonJS server loads a generated copy,
 * shared/private-health.cjs. After editing this file run
 * `node scripts/build-shared-cjs.js`; test/shared-cjs.test.js fails if the copy
 * is stale. Keep this module free of imports, and export only with
 * `export function` / `export const`.
 *
 * Education only: these numbers describe the rules. They never recommend
 * taking out (or dropping) hospital cover.
 */

const toUpTo = (v) => (v === null || v === undefined ? Infinity : Number(v));
const money = (v) => Math.max(0, Number(v) || 0);
const cents = (v) => Math.round(v * 100) / 100;

/**
 * MLS tiers for a household, with open-ended ceilings as Infinity.
 * Singles use `mlsSinglesTiers`. Families (a spouse, or any dependent child)
 * use `privateHealth.mlsFamilyTiers`; every family threshold rises by
 * `mlsFamilyChildIncrement` for each MLS dependent child after the first.
 */
function mlsTiersFor(set, { family = false, dependentChildren = 0 } = {}) {
  if (!family) {
    return set.mlsSinglesTiers.map((t) => ({ upTo: toUpTo(t.upTo), rate: t.rate }));
  }
  const ph = set.privateHealth;
  if (!ph || !Array.isArray(ph.mlsFamilyTiers)) {
    throw new Error(`No MLS family thresholds for ${set.fy}`);
  }
  const children = Math.max(0, Math.floor(Number(dependentChildren) || 0));
  const lift = Math.max(0, children - 1) * ph.mlsFamilyChildIncrement;
  return ph.mlsFamilyTiers.map((t) => ({ upTo: toUpTo(t.upTo) + lift, rate: t.rate }));
}

/**
 * Medicare levy surcharge for one person for a financial year.
 *
 * - `income`: this person's income for MLS purposes. Maal approximates it
 *   with the profile's gross income (the ATO adds reportable fringe benefits,
 *   net investment losses and reportable super contributions).
 * - `partnerIncome`: a spouse's income for MLS purposes. For families the tier
 *   is set by the COMBINED income, but each person pays the surcharge on their
 *   own income only.
 * - `family`: true with a spouse or any dependent child (a single parent uses
 *   the family thresholds too).
 *
 * Returns the tier (0 = base tier, no surcharge), the rate, the base-tier
 * threshold that applied, and the surcharge in dollars (to the cent). With
 * `hasHospitalCover` the surcharge is 0 but the tier is still reported.
 */
function computeMls(
  { income, partnerIncome = 0, family = false, dependentChildren = 0, hasHospitalCover = false },
  set,
) {
  const own = money(income);
  const isFamily = Boolean(family);
  const incomeForTier = isFamily ? own + money(partnerIncome) : own;
  const tiers = mlsTiersFor(set, { family: isFamily, dependentChildren });
  let tier = tiers.findIndex((t) => incomeForTier <= t.upTo);
  if (tier === -1) tier = tiers.length - 1;
  const rate = tiers[tier].rate;
  return {
    fy: set.fy,
    family: isFamily,
    incomeForTier,
    threshold: tiers[0].upTo,
    tiers,
    tier,
    rate,
    surcharge: hasHospitalCover ? 0 : cents(own * rate),
  };
}

/**
 * Lifetime Health Cover loading as a fraction of the hospital premium, for
 * someone without hospital cover on their LHC base day who joins now:
 * `loadingPerYear` for every year over `loadingFreeAge`, using their age on
 * the 1 July before joining, capped at `maxLoading`. The loading is removed
 * after `removedAfterContinuousYears` of continuous cover.
 */
function lhcLoadingRate(ageOnJuly1, set) {
  const lhc = set.privateHealth && set.privateHealth.lhc;
  if (!lhc) throw new Error(`No Lifetime Health Cover constants for ${set.fy}`);
  const age = Math.floor(Number(ageOnJuly1) || 0);
  const years = Math.max(0, age - lhc.loadingFreeAge);
  // Round to whole basis points so 0.02 * 3 reads as 0.06, not 0.060000000000000005.
  return Math.min(lhc.maxLoading, Math.round(years * lhc.loadingPerYear * 10000) / 10000);
}

/**
 * Side-by-side figures for an MLS-versus-cover check: this FY's MLS without hospital
 * cover, and a user-entered annual hospital premium with any LHC loading
 * applied. It reports both numbers and deliberately picks no winner.
 *
 * `hasHospitalCover`: the person already holds hospital cover, so no MLS is
 * payable and no new loading applies (an existing loading is already in the
 * premium they pay).
 */
function compareMlsWithPremium(
  { income, partnerIncome = 0, family = false, dependentChildren = 0, age, annualPremium, hasHospitalCover = false },
  set,
) {
  const mls = computeMls({ income, partnerIncome, family, dependentChildren, hasHospitalCover }, set);
  const mlsWithoutCover = hasHospitalCover
    ? computeMls({ income, partnerIncome, family, dependentChildren, hasHospitalCover: false }, set).surcharge
    : mls.surcharge;
  const basePremium = cents(money(annualPremium));
  const loadingRate = hasHospitalCover ? 0 : lhcLoadingRate(age, set);
  const loadingAmount = cents(basePremium * loadingRate);
  return {
    mls,
    mlsWithoutCover,
    basePremium,
    loadingRate,
    loadingAmount,
    premiumWithLoading: cents(basePremium + loadingAmount),
    loadingRemovedAfterYears: set.privateHealth.lhc.removedAfterContinuousYears,
  };
}

module.exports = { mlsTiersFor, computeMls, lhcLoadingRate, compareMlsWithPremium };
