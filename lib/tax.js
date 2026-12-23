// lib/tax.js
// Indicative Australian resident income-tax estimate for a member's profile:
// the Home "Tax impact" tile, the advisor's tax bracket card and the ESS tax
// estimate (lib/equity.js). The maths lives in lib/au-constants.js:
// computeIncomeTax (standard deduction, brackets, low income tax offset,
// Medicare levy) plus computeHecsRepayment. Do not add tax rules here, or the
// Home tile will disagree with the advisor and the forecast again (HEL-181).
// Assumes all profile income is labour income with no other covered
// work-related claims. Educational estimate only: ignores other offsets and
// deductions, salary packaging and the Medicare levy surcharge.

const { getConstants, computeIncomeTax, computeHecsRepayment } = require('./au-constants');

function estimateTax(profile, date) {
  const income = Number(profile && profile.annual_income) || 0;
  if (income <= 0) return { hasData: false };

  const t = computeIncomeTax(income, date);
  // Repayment income starts from taxable income; the standard deduction is not added back.
  const hecs = computeHecsRepayment(t.taxableIncome, profile.hecs_balance, date).annualRepayment;
  const total = t.totalTax + hecs;
  const { incomeTaxBrackets, medicare } = getConstants(date);

  return {
    hasData: true,
    income,
    standardDeduction: t.standardDeduction,
    taxableIncome: t.taxableIncome,
    incomeTax: t.incomeTax,
    medicare: t.medicare,
    hecs,
    total,
    takeHome: Math.round(income - total),
    takeHomeMonthly: Math.round((income - total) / 12),
    effectiveRate: Math.round((total / income) * 1000) / 10,
    marginalRate: Math.round((incomeTaxBrackets.find(b => t.taxableIncome <= b.upTo).rate + medicare.levyRate) * 100),
  };
}

module.exports = { estimateTax };
