'use strict';

const { MAX_RETIREMENT_AGE } = require('../retirement-age');

const { getConstants } = require('../au-constants');

// ASFA comfortable retirement lump sums needed at 67 (homeowner, part Age
// Pension). They live in the reviewed constants (shared/au-constants.json →
// asfa), so an ASFA revision is a data change, not a code change.
const { comfortableSingle: ASFA_COMFORTABLE_SINGLE, comfortableCouple: ASFA_COMFORTABLE_COUPLE } = getConstants().asfa;

/**
 * Projects superannuation balance to retirement using AU-specific rules.
 * - Employer SG: the current legislated rate on gross salary (lib/au-constants.js)
 * - Investment returns applied annually after contributions
 * - Does not model tax on contributions (pre-tax contributions taxed at 15% in fund —
 *   included as a simplification by reducing effective return slightly if needed by caller)
 *
 * @param {object} p
 * @param {number} p.currentBalance       Current super balance (AUD)
 * @param {number} p.salary               Annual gross salary (AUD)
 * @param {number} p.age                  Current age (years)
 * @param {number} [p.retirementAge=67]   Target retirement age (at most 100)
 * @param {number} [p.extraAnnual=0]      Extra voluntary contributions per year (AUD, post-tax)
 * @param {number} [p.returnRate=0.07]    Assumed annual net return (default 7% = balanced fund long-run)
 * @param {string} [p.maritalStatus='single'] 'single' | 'couple' — affects ASFA benchmark
 * @returns {{
 *   projectedBalance: number,
 *   asfaTarget: number,
 *   asfaGap: number,
 *   onTrack: boolean,
 *   yearsToRetirement: number,
 *   totalEmployerContributions: number,
 *   totalVoluntaryContributions: number,
 *   yearByYear: Array<{ age: number, balance: number, employerContrib: number, voluntaryContrib: number }>
 * }}
 */
function superProjection({
  currentBalance,
  salary,
  age,
  retirementAge = 67,
  extraAnnual = 0,
  returnRate = 0.07,
  maritalStatus = 'single',
}) {
  if (!isFinite(currentBalance) || currentBalance < 0) throw new Error('currentBalance must be non-negative');
  if (!isFinite(salary) || salary < 0) throw new Error('salary must be non-negative');
  if (!isFinite(age) || age < 15 || age >= 100) throw new Error('age must be between 15 and 99');
  if (!isFinite(retirementAge) || retirementAge <= age) throw new Error('retirementAge must be greater than age');
  // Bound the loop even when a caller passes a legacy stored retirement age.
  if (retirementAge > MAX_RETIREMENT_AGE) throw new Error(`retirementAge must be at most ${MAX_RETIREMENT_AGE}`);
  if (!isFinite(returnRate) || returnRate < -1) throw new Error('returnRate must be > -1');
  if (!isFinite(extraAnnual) || extraAnnual < 0) throw new Error('extraAnnual must be non-negative');

  const { sgRate } = getConstants().super; // super guarantee rate for the current financial year
  const asfaTarget = maritalStatus === 'couple' ? ASFA_COMFORTABLE_COUPLE : ASFA_COMFORTABLE_SINGLE;
  const yearsToRetirement = retirementAge - age;

  const yearByYear = [];
  let balance = currentBalance;
  let totalEmployer = 0;
  let totalVoluntary = 0;

  for (let y = 0; y < yearsToRetirement; y++) {
    const employerContrib = salary * sgRate;
    const voluntaryContrib = extraAnnual;

    // Contributions added mid-year approximation: half before return, half after
    const midYearBalance = balance + (employerContrib + voluntaryContrib) / 2;
    balance = midYearBalance * (1 + returnRate) + (employerContrib + voluntaryContrib) / 2;

    totalEmployer += employerContrib;
    totalVoluntary += voluntaryContrib;

    yearByYear.push({
      age: age + y + 1,
      balance: Math.round(balance),
      employerContrib: Math.round(employerContrib),
      voluntaryContrib: Math.round(voluntaryContrib),
    });
  }

  const projectedBalance = Math.round(balance);
  const asfaGap = asfaTarget - projectedBalance;

  return {
    projectedBalance,
    asfaTarget,
    asfaGap,
    onTrack: projectedBalance >= asfaTarget,
    yearsToRetirement,
    totalEmployerContributions: Math.round(totalEmployer),
    totalVoluntaryContributions: Math.round(totalVoluntary),
    yearByYear,
  };
}

module.exports = { superProjection, ASFA_COMFORTABLE_SINGLE, ASFA_COMFORTABLE_COUPLE };
