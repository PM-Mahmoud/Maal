// lib/score-formula.js: the one HelloMaal Score formula.
//
// Used by the signed-in score (lib/maal-score.js: app, AI chat, widgets, email
// digest) and by the free score at /score (lib/quick-score.js). The browser
// loads this same file from GET /score/score-formula.js, so keep it plain
// ES2018 with no requires. test/score-formula.test.js pins the numbers.
//
// Five parts, each 0-100, or null when it can't be measured. A null part is
// left out and the other weights are rescaled, so missing data never earns or
// loses points. Sources and reasons for every number: docs/score-method.md.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HMScoreFormula = factory();
}(typeof self !== 'undefined' ? self : this, function () {
'use strict';

const METHODOLOGY = 'maal-health-rules-v3';
const WEIGHTS = { savings: 0.30, debt: 0.20, super: 0.20, wealth: 0.15, protection: 0.15 };
const LABELS = {
  savings: 'Cash buffer', debt: 'Debts vs income', super: 'Super on track', wealth: 'Net worth for your age', protection: 'Safety net',
};
// The finance term for each part, said once on its own page and given to HelloMaal AI.
const TERMS = {
  savings: 'Liquidity', debt: 'Debt-to-income', super: 'Super adequacy', wealth: 'Wealth accumulation', protection: 'Risk protection',
};
const PART_KEYS = Object.keys(WEIGHTS);

// ASFA comfortable lump sums at 67, the SG rate, the concessional cap and the
// HECS-HELP repayment thresholds. Same
// figures as shared/au-constants.json (checked in the test); the server passes
// the current ones in.
const DEFAULTS = { asfaSingle: 630000, asfaCouple: 730000, sgRate: 0.12, concessionalCap: 32500,
  hecs: { standardDeduction: 1000, minThreshold: 69528, band1To: 129717, band1Rate: 0.15, band2Rate: 0.17, tenPercentAbove: 186050, topRate: 0.1 },
};
const RETIREMENT_AGE = 67;

// Each curve is [input, points] pairs joined by straight lines.
const CURVES = {
  // Months of expenses covered. Our own points: half a month is where money
  // stress peaks (RBA), then one, three and six months.
  buffer: [[0, 0], [0.5, 30], [1, 45], [3, 80], [6, 100]],
  // Spending as a share of the money that comes in.
  spend: [[0.8, 100], [1, 50], [1.1, 25], [1.25, 0]],
  // Debt other than the home loan and HECS-HELP, as a share of yearly income.
  load: [[0, 100], [0.2, 75], [0.5, 40], [1, 0]],
  // All repayments, home loan and HECS-HELP included, as a share of yearly income.
  repayments: [[0, 100], [0.2, 80], [0.3, 60], [0.4, 25], [0.5, 0]],
  // Net worth as a multiple of the ABS median for the member's age.
  level: [[0, 0], [0.2, 25], [1, 65], [2.4, 100]],
  // Change in net worth over 12 months, as a share of yearly income.
  growth: [[-0.1, 0], [0, 50], [0.1, 100]],
};
const PROTECTION_POINTS = { income: 45, life: 25, will: 15, attorney: 15 };
const CARD_WEIGHT = 1.6; // card balances carried month to month
const SHARE_HAIRCUT = 0.5; // shares count at half value...
const SHARE_MONTHS_CAP = 3; // ...and only up to three months of expenses
const HOME_RATE = 0.06;
const HOME_YEARS = 25;
const OTHER_DEBT_REPAYMENT = 0.24; // of the balance, a year
const LOW_BUFFER_MONTHS = 0.5;
const LOW_BUFFER_CAP = 64; // top of Steady

// ABS Household Income and Wealth 2019-20, Table 9.2: median net worth of
// people living alone and of couples without children, less mean home
// contents (which members don't record). First point: Table 10.2, households
// aged 15-24. In $'000 at 2019-20 prices, at the midpoint of each ABS age band.
const ABS_MEDIAN = {
  single: [[21, 34.6 - 19.6], [28, 78.9 - 23.6], [45, 272 - 46.1], [60, 527.8 - 55.9], [74, 560.1 - 57.5]],
  couple: [[21, 34.6 - 19.6], [28, 175.5 - 40.3], [45, 604.3 - 74.1], [60, 1258.5 - 115], [74, 1066.8 - 105.6]],
};
// ABS Consumer Price Index, average of 2019-20 to September 2026.
const CPI_UPLIFT = 103.64 / 80.32;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const has = (v) => v !== null && v !== undefined;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

function curve(x, points) {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (x > points[i][0]) continue;
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points[points.length - 1][1];
}

/** Weighted average of the [score, weight] pairs that have a score. */
function average(checks) {
  const on = checks.filter(([v]) => has(v));
  const weight = on.reduce((sum, [, w]) => sum + w, 0);
  return weight ? on.reduce((sum, [v, w]) => sum + v * w, 0) / weight : null;
}

/** Yearly principal-and-interest repayments on a home loan. */
function homeRepayments(balance, rate) {
  const b = num(balance);
  if (b <= 0) return 0;
  const r = (num(rate) > 0 ? num(rate) : HOME_RATE) / 12;
  return ((b * r) / (1 - (1 + r) ** -(HOME_YEARS * 12))) * 12;
}

/**
 * The year's compulsory HECS-HELP repayment: nothing up to the threshold, and
 * never more than the balance. Same sums as computeHecsRepayment in
 * lib/au-constants.js, which the browser can't load (compared in the test).
 */
function hecsRepayment(income, balance, h) {
  const i = num(income);
  if (num(balance) <= 0 || i <= h.minThreshold) return 0;
  const due = i > h.tenPercentAbove ? i * h.topRate
    : (Math.min(i, h.band1To) - h.minThreshold) * h.band1Rate + Math.max(0, i - h.band1To) * h.band2Rate;
  return Math.round(Math.min(due, num(balance)));
}

/** Yearly HECS-HELP repayments in the household: each loan on its own holder's income, after the standard deduction, as tax works it out (lib/tax.js). */
function hecsYearly(f, h) {
  const partners = Math.min(num(f.partnerHecs), num(f.hecs));
  const taxable = (income) => Math.max(0, num(income) - num(h.standardDeduction));
  return hecsRepayment(taxable(f.income), num(f.hecs) - partners, h) + hecsRepayment(taxable(f.partnerIncome), partners, h);
}

/** Super at 67 in today's dollars, the way ASFA works out its on-track balances. */
function superAt67(f, k) {
  const growth = 1.0575 / 1.0275 - 1; // 5.75% returns less 2.75% wage growth
  const beforeTax = Math.min(num(f.income) * (has(f.sgRate) ? f.sgRate : k.sgRate) + num(f.salarySacrifice), k.concessionalCap);
  const yearly = beforeTax * 0.85 + num(f.afterTaxSuper) - 600; // 15% contributions tax, $600 fees
  let balance = num(f.superBalance);
  for (let age = f.age; age < RETIREMENT_AGE; age++) balance = (balance + yearly / 2) * (1 + growth) + yearly / 2;
  return Math.max(0, balance);
}

function wealthMedian(age, couple) {
  return curve(age, ABS_MEDIAN[couple ? 'couple' : 'single']) * 1000 * CPI_UPLIFT;
}

function savingsPart(f) {
  if (!has(f.cash) || !(num(f.expenses) > 0)) return { score: null };
  const cashMonths = Math.max(0, num(f.cash)) / f.expenses;
  const withShares = Math.min(SHARE_MONTHS_CAP, cashMonths + (num(f.investments) * SHARE_HAIRCUT) / f.expenses);
  const months = Math.max(cashMonths, withShares);
  const spend = has(f.spendShare) ? curve(f.spendShare, CURVES.spend) : null;
  return {
    score: average([[curve(months, CURVES.buffer), 2], [spend, 1]]),
    months, cashMonths, spendShare: has(f.spendShare) ? f.spendShare : null,
  };
}

function debtPart(f, k) {
  if (!has(f.debt)) return { score: null };
  const owed = num(f.debt) + num(f.homeLoan);
  const income = num(f.income);
  const household = income + num(f.partnerIncome) + num(f.rent);
  if (income <= 0 && !f.noIncome) return { score: null }; // income not given yet
  if (household <= 0) return owed > 0 ? { score: null } : { score: 100, load: 0, repaymentShare: 0, repayments: 0, hecsRepayments: 0, household };
  const carried = Math.min(num(f.cardCarried), num(f.debt));
  const load = (num(f.debt) + carried * (CARD_WEIGHT - 1)) / (income > 0 ? income + num(f.sharedIncome) : household);
  const home = has(f.homeRepayments) ? num(f.homeRepayments) : homeRepayments(f.homeLoan);
  const other = has(f.debtRepayments) ? num(f.debtRepayments) : num(f.debt) * OTHER_DEBT_REPAYMENT;
  // Only the yearly repayment counts here. The balance comes off net worth.
  const hecs = hecsYearly(f, k.hecs);
  const repaymentShare = (home + other + hecs) / household;
  return {
    score: average([[curve(load, CURVES.load), 1], [curve(repaymentShare, CURVES.repayments), 1]]),
    load, repaymentShare, repayments: home + other + hecs, homeRepayments: home, hecsRepayments: hecs, household,
  };
}

function superPart(f, k) {
  if (!has(f.age) || !has(f.superBalance)) return { score: null };
  const goal = f.couple ? k.asfaCouple / 2 : k.asfaSingle; // the couple goal is shared
  if (f.age < RETIREMENT_AGE) {
    if (!(num(f.income) > 0) && !f.noIncome) return { score: null };
    const projected = superAt67(f, k);
    return { score: clamp((projected / goal) * 100, 0, 100), projected, goal };
  }
  // ASFA's standard draws super down to 92, so the goal shrinks from 67.
  const now = goal * clamp((92 - f.age) / 25, 0.1, 1);
  return { score: clamp((num(f.superBalance) / now) * 100, 0, 100), projected: num(f.superBalance), goal: now };
}

function netWorthOf(f) {
  return num(f.cash) + num(f.investments) + num(f.superBalance) + num(f.property) + num(f.other)
    - num(f.homeLoan) - num(f.hecs) - num(f.debt);
}

function wealthPart(f) {
  // Net worth is only fair to judge once we know the cash, the super, what is owed and what a home with a loan on it is worth.
  if (!has(f.age) || !has(f.cash) || !has(f.debt) || !has(f.superBalance) || f.homeUnvalued === true) return { score: null };
  const netWorth = netWorthOf(f);
  const median = wealthMedian(f.age, f.couple && f.householdMoney);
  // Growth stops counting from 67 or without a wage: drawing down is expected then.
  const growth = has(f.netWorthGrowth) && num(f.income) > 0 && f.working && f.age < RETIREMENT_AGE
    ? f.netWorthGrowth / num(f.income) : null;
  return {
    score: average([[curve(netWorth / median, CURVES.level), 1], [growth === null ? null : curve(growth, CURVES.growth), 1]]),
    netWorth, median, growth,
  };
}

/** The protection checks, and whether each applies. `held` is null when unanswered. */
function protectionChecks(f) {
  const answer = (v) => (typeof v === 'boolean' ? v : null);
  const reliedOn = num(f.dependants) > 0 || num(f.homeLoan) > 0 || !!f.couple;
  return [
    { key: 'income', applies: !!f.working, held: answer(f.incomeProtection) },
    // Cover someone holds still counts once nobody relies on it, so paying off a
    // home loan can't lower the score.
    { key: 'life', applies: reliedOn || f.lifeCover === true, held: answer(f.lifeCover) },
    { key: 'will', applies: true, held: answer(f.will) },
    { key: 'attorney', applies: true, held: answer(f.attorney) },
  ].map((c) => ({ ...c, points: PROTECTION_POINTS[c.key] }));
}

function protectionPart(f) {
  const checks = protectionChecks(f);
  const on = checks.filter((c) => c.applies);
  // Every question that applies needs an answer, so answering only the
  // favourable ones can't lift the score.
  if (on.some((c) => c.held === null)) return { score: null, checks };
  return { score: average(on.map((c) => [c.held ? 100 : 0, c.points])), checks };
}

/**
 * Facts read by the parts (all optional, dollars unless stated):
 *   age, income, noIncome (the member says they don't work), working,
 *   partnerIncome, sharedIncome (partner income, when partner-owned debts are
 *   included), rent, couple, householdMoney (partner's money is included),
 *   dependants, cash (offset included), expenses (a month), spendShare (0-1+),
 *   investments, property, homeUnvalued (owns or owes on a home whose value
 *   isn't known), other, superBalance,
 *   sgRate (0-1), salarySacrifice, afterTaxSuper, homeLoan,
 *   homeRepayments (a year), hecs, partnerHecs (part of hecs), debt (everything else; null = not known),
 *   cardCarried (part of debt), debtRepayments (a year),
 *   netWorthGrowth (over 12 months), incomeProtection, lifeCover, will, attorney.
 */
function scoreParts(facts, constants) {
  const k = { ...DEFAULTS, ...(constants || {}) };
  // Anything that isn't a real number or an answer is treated as missing.
  const f = Object.fromEntries(Object.entries(facts || {}).map(([key, v]) => {
    if (typeof v === 'boolean') return [key, v];
    const n = v === null || v === undefined || v === '' ? NaN : Number(v);
    return [key, Number.isFinite(n) ? n : null];
  }));
  return { savings: savingsPart(f), debt: debtPart(f, k), super: superPart(f, k), wealth: wealthPart(f), protection: protectionPart(f) };
}

/** Weighted average of the parts that could be measured, or null when none could. */
function combine(parts) {
  return average(PART_KEYS.map((key) => [parts[key].score, WEIGHTS[key]]));
}

/**
 * The full score. It needs liquidity, debt and at least one other part;
 * otherwise `score` is null.
 */
function scoreFacts(facts, constants) {
  return finish(scoreParts(facts, constants));
}

/** The final score from the parts, with the two rules on top. */
function finish(parts) {
  const measured = PART_KEYS.filter((key) => has(parts[key].score));
  const ready = has(parts.savings.score) && has(parts.debt.score) && measured.length >= 3;
  const raw = ready ? combine(parts) : null;
  // With under two weeks of expenses to hand, the score can't pass Steady, so
  // strong paperwork or a big house can't hide the main warning sign.
  const capped = ready && parts.savings.months < LOW_BUFFER_MONTHS && Math.round(raw) > LOW_BUFFER_CAP;
  return { score: ready ? (capped ? LOW_BUFFER_CAP : Math.round(raw)) : null, capped, parts, measured };
}

/** Each part's real share of the score once unmeasured parts are left out. */
function shares(parts) {
  const total = PART_KEYS.reduce((sum, key) => sum + (has(parts[key].score) ? WEIGHTS[key] : 0), 0);
  return Object.fromEntries(PART_KEYS.map((key) => [key, has(parts[key].score) ? WEIGHTS[key] / total : 0]));
}

return {
  METHODOLOGY, WEIGHTS, LABELS, TERMS, PART_KEYS, DEFAULTS, CURVES, PROTECTION_POINTS, RETIREMENT_AGE, LOW_BUFFER_CAP, LOW_BUFFER_MONTHS,
  OTHER_DEBT_REPAYMENT, curve, homeRepayments, hecsRepayment, hecsYearly, superAt67, wealthMedian, netWorthOf, scoreParts, combine, scoreFacts, finish, shares,
};
}));
