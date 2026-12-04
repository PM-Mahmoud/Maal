// lib/tax.js
// Indicative Australian resident income-tax estimate for the Tax Impact widget.
// All rates/thresholds come from lib/au-constants.js (FY-keyed, single source
// of truth) — brackets + 2% Medicare levy + marginal HECS repayment.
// Applies the standard deduction where the FY has one (from 2026-27),
// assuming all profile income is labour income and no other covered
// work-related claims. Educational estimate only — ignores offsets (LITO),
// other deductions, salary packaging and Medicare levy surcharge.

const { getConstants, medicareLevy, standardDeduction } = require('./au-constants');

function incomeTax(income, brackets) {
  let tax = 0;
  let lower = 0;
  for (const b of brackets) {
    if (income <= lower) break;
    tax += (Math.min(income, b.upTo) - lower) * b.rate;
    lower = b.upTo;
  }
  return tax;
}

// Marginal HECS system (from 1 July 2025): nothing below the threshold, then
// band rates on income above each boundary; a flat top rate of total once far
// enough above (all rates/thresholds sourced from lib/au-constants.js).
function hecsRepayment(income, hecsBalance, h) {
  if (!hecsBalance || hecsBalance <= 0 || income <= h.minThreshold) return 0;
  let repayment;
  if (income > h.tenPercentAbove) {
    repayment = income * h.topRate;
  } else {
    repayment =
      Math.max(0, Math.min(income, h.band1To) - h.minThreshold) * h.band1Rate +
      Math.max(0, income - h.band1To) * h.band2Rate;
  }
  return Math.min(repayment, hecsBalance);
}

function estimateTax(profile, date) {
  const c = getConstants(date);
  const income = Number(profile && profile.annual_income) || 0;
  const hecsBalance = Number(profile && profile.hecs_balance) || 0;
  if (income <= 0) return { hasData: false };

  const sd = standardDeduction(income, date);
  const taxable = income - sd;
  const base = incomeTax(taxable, c.incomeTaxBrackets);
  const medicare = medicareLevy(taxable, date); // includes the low-income shading-in band
  // Repayment income starts from taxable income; the standard deduction is not added back.
  const hecs = hecsRepayment(taxable, hecsBalance, c.hecs);
  const total = base + medicare + hecs;

  return {
    hasData: true,
    income,
    standardDeduction: Math.round(sd),
    taxableIncome: Math.round(taxable),
    incomeTax: Math.round(base),
    medicare: Math.round(medicare),
    hecs: Math.round(hecs),
    total: Math.round(total),
    takeHome: Math.round(income - total),
    takeHomeMonthly: Math.round((income - total) / 12),
    effectiveRate: Math.round((total / income) * 1000) / 10,
    marginalRate: Math.round((c.incomeTaxBrackets.find(b => taxable <= b.upTo).rate * 100 + c.medicare.levyRate * 100)),
  };
}

module.exports = { estimateTax };
