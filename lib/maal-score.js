'use strict';
// lib/maal-score.js
// ─────────────────────────────────────────────────────────────────────────────
// The signed-in HelloMaal Score: one 0–100 number for a member's financial
// health, worked out from their own records.
//
//   Part (stored key)              Weight  What it measures
//   Liquidity (savings)              30%   Months of expenses covered; spending vs. money coming in
//   Debt-to-income (debt)            20%   Other debt vs. income, and all repayments vs. income
//   Super adequacy (super)           20%   Super on track for ASFA's comfortable standard
//   Wealth accumulation (wealth)     15%   Net worth vs. the ABS median for their age, and its growth
//   Risk protection (protection)     15%   Income protection, life cover, will, power of attorney
//
// The maths is in lib/score-formula.js, shared with the free score. The facts
// come from lib/score-inputs.js. This file adds the wording, the evidence
// behind each part (`rules`) and the shape the app reads. The part keys stay as
// they were, because stored history, steps and links use them.
//
// Bands: 80+ Excellent · 65–79 Strong · 50–64 Steady · 35–49 Stretched · <35 At Risk
// ─────────────────────────────────────────────────────────────────────────────

const formula = require('./score-formula');
const { profileFacts } = require('./score-inputs');
const { getConstants } = require('./au-constants');

const aud = (n) => (n < 0 ? '−$' : '$') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-AU');
const rounded = (value, places = 2) => {
  const factor = 10 ** places;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
};
const percent = (share) => rounded(share * 100, 1);

function band(score) {
  if (score == null) return null;
  return score >= 80 ? 'Excellent' : score >= 65 ? 'Strong' : score >= 50 ? 'Steady' : score >= 35 ? 'Stretched' : 'At Risk';
}

/** The figures the formula takes from the reviewed constants for this year. */
function scoreConstants(date) {
  const c = getConstants(date);
  return {
    asfaSingle: c.asfa.comfortableSingle, asfaCouple: c.asfa.comfortableCouple,
    sgRate: c.super.sgRate, concessionalCap: c.super.concessionalCap,
    hecs: { ...c.hecs, standardDeduction: c.standardDeduction ? c.standardDeduction.amount : 0 },
  };
}

/** What each part still needs, in plain words. Empty when it can be measured. */
function missingFor(key, f, part) {
  const need = [];
  if (key === 'savings') {
    if (f.cash === null) need.push('your cash and savings');
    if (!(f.expenses > 0)) need.push('your monthly expenses');
  } else if (key === 'debt') {
    if (!(f.income > 0) && part.score === null && !(f.noIncome && (f.partnerIncome > 0 || f.rent > 0 || (f.debt === 0 && !f.homeLoan)))) need.push(f.noIncome ? 'your income, such as a pension, or your partner’s' : 'your income');
    if (f.debt === null) need.push(f.debtMissing ? 'the balance of the loan you told us about' : 'what you owe, or that you owe nothing');
  } else if (key === 'super') {
    if (f.age === null) need.push('your date of birth');
    if (f.superBalance === null) need.push('your super balance');
    if (!(f.income > 0) && !f.noIncome && !(f.age >= formula.RETIREMENT_AGE)) need.push('your income');
  } else if (key === 'wealth') {
    if (f.age === null) need.push('your date of birth');
    if (f.cash === null) need.push('your cash and savings');
    if (f.superBalance === null) need.push('your super balance');
    if (f.debt === null) need.push('what you owe, or that you owe nothing');
    if (f.homeUnvalued) need.push('what your home is worth');
  } else {
    const open = part.checks.filter((c) => c.applies && c.held === null).map((c) => c.key);
    if (open.includes('income') || open.includes('life')) need.push('your insurance answers');
    if (open.includes('will') || open.includes('attorney')) need.push('your will and power of attorney answers');
  }
  return part.score === null ? need : [];
}

const listWords = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

function buildRules(f, parts, k) {
  const measured = (key) => parts[key].score !== null;
  const needs = (key) => `Add ${listWords(missingFor(key, f, parts[key]))} to include this part.`;
  const { savings, debt, super: sup, wealth, protection } = parts;
  const held = protection.checks.filter((c) => c.applies && c.held);
  const applying = protection.checks.filter((c) => c.applies);
  return [
    {
      key: 'savings', title: 'Keep six months of expenses within reach', pillar_weight: formula.WEIGHTS.savings,
      inputs: { cash_savings: f.cash, monthly_expenses: f.expenses, monthly_expenses_source: f.expensesSource, investments: f.investments, spending_share_of_income: f.spendShare },
      assumptions: { shares_counted_at: 0.5, shares_counted_up_to_months: 3, spending_share_weight: f.spendShare === null ? 0 : 1 / 3 },
      formula: 'points for (cash + half of shares, up to 3 months) / monthly expenses, then spending / money coming in',
      observed: { value: measured('savings') ? rounded(savings.months, 1) : null, unit: 'months' },
      target: { operator: '>=', value: 6, unit: 'months' },
      status: !measured('savings') ? 'needs_data' : savings.months >= 6 ? 'healthy' : 'attention',
      explanation: !measured('savings') ? needs('savings')
        : `${rounded(savings.months, 1)} months of expenses are covered. Six months scores in full.${f.spendShare === null ? '' : ` You spend about ${Math.round(f.spendShare * 100)}% of the money coming in; 80% or less scores in full.`}`,
    },
    {
      key: 'debt', title: 'Keep all repayments under 30% of income', pillar_weight: formula.WEIGHTS.debt,
      inputs: { other_debt: f.debt, card_balances_carried: rounded(f.cardCarried), home_loan: rounded(f.homeLoan), hecs_help_debt: rounded(f.hecs), hecs_help_repayments: f.income > 0 || f.noIncome ? formula.hecsYearly(f, k.hecs) : null, annual_income: f.income > 0 ? f.income : null, partner_income: f.partnerIncome || null },
      assumptions: { card_balance_weight: 1.6, home_loan_terms_when_unknown: '6% over 25 years', other_debt_repayments_when_unknown: '24% of the balance a year', hecs_help: 'the balance is taken off net worth; only the yearly compulsory repayment counts here' },
      formula: 'average of points for other debt / income and points for all repayments / household income',
      observed: { value: measured('debt') ? percent(debt.repaymentShare) : null, unit: 'percent' },
      target: { operator: '<=', value: 30, unit: 'percent' },
      other_debt_percent: measured('debt') ? percent(debt.load) : null,
      status: !measured('debt') ? 'needs_data' : debt.repaymentShare <= 0.3 && debt.load <= 0.3 ? 'healthy' : 'attention',
      explanation: !measured('debt') ? needs('debt')
        : f.debt + f.homeLoan <= 0 && !debt.hecsRepayments ? `You have no debt repayments that count here.${f.hecs > 0 ? ' Your HECS-HELP balance is taken off your net worth instead.' : ''}`
        : `Repayments take about ${percent(debt.repaymentShare)}% of income; above 30% is a common warning line.${debt.hecsRepayments > 0 ? ` That includes about ${aud(debt.hecsRepayments)} a year for HECS-HELP.` : ''}${f.debt > 0 ? ` Debts other than a home loan come to ${percent(debt.load)}% of a year’s income.` : ''}`,
    },
    {
      key: 'super', title: 'Super on track for a comfortable retirement', pillar_weight: formula.WEIGHTS.super,
      inputs: { current_super_account_balance: f.superBalance, annual_income: f.income > 0 ? f.income : null, age: f.age, salary_sacrifice: f.salarySacrifice || null, after_tax_contributions: f.afterTaxSuper || null },
      assumptions: { retirement_age: formula.RETIREMENT_AGE, employer_rate: f.sgRate === null ? k.sgRate : f.sgRate, yearly_return: 0.0575, wage_growth: 0.0275, yearly_fees: 600, benchmark: f.couple ? 'ASFA comfortable couple, half each' : 'ASFA comfortable single', dollars: 'today’s' },
      formula: 'projected super at 67 / ASFA comfortable balance, both in today’s dollars',
      observed: { value: measured('super') ? rounded(sup.projected, 0) : null, unit: 'AUD in today’s dollars' },
      target: { operator: '>=', value: measured('super') ? rounded(sup.goal, 0) : f.couple ? k.asfaCouple / 2 : k.asfaSingle, unit: 'AUD in today’s dollars' },
      status: !measured('super') ? 'needs_data' : sup.projected >= sup.goal ? 'healthy' : 'attention',
      explanation: !measured('super') ? needs('super')
        : f.age >= formula.RETIREMENT_AGE ? `Your super is ${aud(sup.projected)}. A comfortable retirement from age ${f.age} needs about ${aud(sup.goal)}.`
        : `Your super could reach about ${aud(sup.projected)} at 67 in today’s dollars. A comfortable retirement needs about ${aud(sup.goal)}.`,
      warnings: [],
    },
    {
      key: 'wealth', title: 'Net worth compared with Australians your age', pillar_weight: formula.WEIGHTS.wealth,
      inputs: { net_worth: measured('wealth') ? rounded(wealth.netWorth) : null, age: f.age, twelve_month_change: f.netWorthGrowth },
      assumptions: { median_source: `ABS Household Income and Wealth 2019–20, ${f.couple && f.householdMoney ? 'couples' : 'people living alone'}, brought to September 2026 prices` },
      formula: 'points for net worth / median for your age, averaged with 12-month change / income when known',
      observed: { value: measured('wealth') ? rounded(wealth.netWorth) : null, unit: 'AUD net worth' },
      target: { operator: '>=', value: measured('wealth') ? rounded(wealth.median, 0) : null, unit: 'AUD net worth' },
      status: !measured('wealth') ? 'needs_data' : wealth.netWorth >= wealth.median ? 'healthy' : 'attention',
      explanation: !measured('wealth') ? needs('wealth')
        : `Your net worth is ${aud(wealth.netWorth)}. The middle for ${f.couple && f.householdMoney ? 'couples' : 'people'} your age is about ${aud(wealth.median)}.`,
    },
    {
      key: 'protection', title: 'Cover and paperwork that protect you', pillar_weight: formula.WEIGHTS.protection,
      inputs: Object.fromEntries(protection.checks.map((c) => [c.key, c.applies ? c.held : 'not_applicable'])),
      assumptions: { points: formula.PROTECTION_POINTS, answers: 'as told to HelloMaal' },
      formula: 'points held / points that apply to you',
      observed: { value: measured('protection') ? held.length : null, unit: 'checks in place' },
      target: { operator: '>=', value: applying.length, unit: 'checks in place' },
      status: !measured('protection') ? 'needs_data' : held.length === applying.length ? 'healthy' : 'attention',
      explanation: !measured('protection') ? needs('protection') : `${held.length} of the ${applying.length} checks that apply to you are in place.`,
    },
  ];
}

function noteFor(key, f, part) {
  if (part.score === null) return 'Not included yet';
  if (key === 'savings') return part.months >= 6 ? '6+ months of expenses covered' : part.months >= 1 ? `${rounded(part.months, 1)} months of expenses covered` : 'Less than 1 month of expenses covered';
  if (key === 'debt') return f.debt + f.homeLoan <= 0 && !part.hecsRepayments ? 'No debts that count here' : `Repayments take ${Math.round(part.repaymentShare * 100)}% of income`;
  if (key === 'super') return part.score >= 100 ? 'On track for a comfortable retirement' : `On track for ${Math.round(part.score)}% of a comfortable balance`;
  if (key === 'wealth') return part.netWorth >= part.median ? 'At or above the middle for your age' : 'Below the middle for your age';
  return part.score >= 100 ? 'Every check that applies is in place' : 'Some cover or paperwork is missing';
}

/**
 * @param {object} profile merged profile (services/financial-health.js
 *   effectiveProfile), or a plain user_profiles row
 * @param {{ today?: Date }} [options]
 * @returns {object} score (null until liquidity, debt and one other part can be
 *   measured), band, pillars, rules, measured, total, capped, needs, hasData
 */
function computeMaalScore(profile, { today } = {}) {
  const facts = profileFacts(profile);
  const k = scoreConstants(today);
  const { score, capped, parts, measured } = formula.scoreFacts(facts, k);
  const share = formula.shares(parts);
  // What the score would gain with this part at 100, the 64 limit included.
  const lift = (key) => {
    if (score === null || parts[key].score === null) return null;
    const full = { ...parts[key], score: 100, ...(key === 'savings' ? { months: 6 } : {}) };
    return Math.max(0, formula.finish({ ...parts, [key]: full }).score - score) || null;
  };
  const pillars = formula.PART_KEYS.map((key) => ({
    key, label: formula.LABELS[key], score: parts[key].score === null ? null : Math.round(parts[key].score),
    weight: formula.WEIGHTS[key], share: rounded(share[key], 4), lift: lift(key), note: noteFor(key, facts, parts[key]),
  }));
  const needs = formula.PART_KEYS.filter((key) => parts[key].score === null)
    .map((key) => ({ key, label: formula.LABELS[key], add: missingFor(key, facts, parts[key]) }));
  return {
    score, band: band(score), pillars, rules: buildRules(facts, parts, k),
    measured: measured.length, total: formula.PART_KEYS.length, capped, needs,
    // Something recorded, even if there isn't enough yet for a score.
    started: measured.length > 0 || facts.income > 0 || facts.cash > 0 || facts.investments > 0 || facts.superBalance > 0 || facts.debt > 0 || facts.hecs > 0,
    methodology_version: formula.METHODOLOGY, hasData: score !== null,
  };
}

/**
 * How many points the score would move if these facts changed, everything else
 * staying the same. Null when there is no score, or the change adds nothing.
 */
function pointsFrom(profile, change, { today } = {}) {
  const facts = profileFacts(profile);
  const k = scoreConstants(today);
  const before = formula.scoreFacts(facts, k);
  if (before.score === null) return null;
  const after = formula.scoreFacts({ ...facts, ...(typeof change === 'function' ? change(facts, before.parts) : change) }, k);
  const lift = after.score - before.score;
  return lift > 0 ? lift : null;
}

module.exports = { computeMaalScore, pointsFrom, scoreConstants, band };
