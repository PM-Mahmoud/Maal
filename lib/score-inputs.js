'use strict';
// lib/score-inputs.js: turns a member's records into the facts the HelloMaal
// Score formula reads (lib/score-formula.js). PURE: no DB, no network.
// services/financial-health.js loads the records. Covered by
// test/score-inputs.test.js.
//
// The rule throughout: a figure the member never gave us is null, not 0, so
// the formula leaves that part out instead of guessing.

const formula = require('./score-formula');
const { autoCategorize, matchKeyword } = require('./transaction-categories');
const { NON_SPEND_GROUPS } = require('./spending-cashflow');
const { debtKind } = require('../shared/debt-kind.cjs');

const DAY = 86400000;
const EMPLOYED = new Set(['full_time', 'part_time', 'casual', 'self_employed', 'contractor']);
// Same midpoints as deriveAge() in db/profiles.js.
const AGE_BAND_MIDPOINTS = { 'under-30': 27, '30-39': 35, '40-49': 45, '50-59': 55, '60+': 65 };

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const counted = (row) => !!row && row.include_in_net_worth !== false;

/** Yearly repayments on a card or loan: what they pay, or an estimate from the balance. */
const repaymentsOn = (balance, paid) => (paid > 0 ? Math.min(paid, balance) : balance * formula.OTHER_DEBT_REPAYMENT);

/** Yearly card repayments if every card balance were cut to `keep` (0-1) of today's. */
const cardRepayments = (cardRows, keep) => (cardRows || []).reduce((sum, c) => sum + repaymentsOn(c.balance * keep, c.paid), 0);

/**
 * What the score needs from the account tables beyond their totals: debts by
 * type, repayments, home loan rates, who owns what, and which kinds of account
 * exist (so a recorded $0 differs from nothing recorded).
 */
function accountDetail({ cashAccounts = [], investments = [], properties = [], debts = [], superAccounts = [], otherAssets = [] } = {}) {
  const live = {
    cash: cashAccounts.filter(counted), investments: investments.filter(counted), properties: properties.filter(counted),
    debts: debts.filter(counted), super: superAccounts.filter(counted), other: otherAssets.filter(counted),
  };
  const hecsRows = debts.filter((d) => debtKind(d) === 'hecs');
  const out = {
    homeLoan: 0, ownHomeLoan: 0, unplacedLoan: 0, homeValue: 0, homeRecorded: false, homeRepayments: 0, cards: 0, hecs: 0, partnerHecs: 0, hecsRecorded: hecsRows.length > 0, debt: 0, debtRepayments: 0, rent: 0, cardRows: [],
    // The member's own HECS-HELP, hidden accounts included: hiding one doesn't stop the tax.
    ownHecs: hecsRows.filter((d) => d.owner !== 'partner').reduce((sum, d) => sum + Math.max(0, num(d.balance)), 0),
    partnerDebts: false, householdMoney: false, cashRecorded: live.cash.length > 0, superRecorded: live.super.length > 0,
    investmentsRecorded: live.investments.length > 0, debtsRecorded: live.debts.length > 0, anyProperty: live.properties.length > 0, anyRecorded: Object.values(live).some((rows) => rows.length > 0),
  };
  for (const p of live.properties) {
    const loan = Math.max(0, num(p.mortgage_balance));
    out.homeLoan += loan;
    // An investment doesn't answer for the home the member lives in. Rent only
    // settles it when nobody chose a type: a home can rent out a room.
    const isHome = p.property_type === 'ppor' || (!['investment', 'commercial'].includes(p.property_type) && !(num(p.rental_income) > 0));
    if (isHome) {
      out.homeRecorded = true;
      out.homeValue += Math.max(0, num(p.value));
      out.ownHomeLoan += loan;
    }
    out.homeRepayments += formula.homeRepayments(loan, num(p.mortgage_rate) / 100);
    out.rent += Math.max(0, num(p.rental_income));
  }
  for (const d of live.debts) {
    const balance = Math.max(0, num(d.balance));
    const bucket = debtKind(d);
    const paid = Math.max(0, num(d.min_payment)) * 12;
    if (bucket === 'hecs') {
      out.hecs += balance;
      if (d.owner === 'partner') out.partnerHecs += balance;
      continue;
    }
    if (bucket === 'mortgage') {
      out.homeLoan += balance;
      // With only an investment property recorded, this loan could be for either.
      if (out.anyProperty && !out.homeRecorded) out.unplacedLoan += balance;
      else out.ownHomeLoan += balance;
      out.homeRepayments += balance > 0 && paid > 0 ? paid : formula.homeRepayments(balance, num(d.interest_rate) / 100);
      continue;
    }
    out.debt += balance;
    if (bucket === 'creditCards') {
      out.cards += balance;
      out.cardRows.push({ balance, paid });
    }
    out.debtRepayments += repaymentsOn(balance, paid);
    if (balance > 0 && d.owner === 'partner') out.partnerDebts = true;
  }
  out.householdMoney = Object.values(live).some((rows) => rows.some((r) => r.owner === 'partner' || r.owner === 'shared'));
  return out;
}

/**
 * A group for a row nobody has categorised. Money in that matches a shop or
 * school by name is a refund when it says so, and pay when it says so or is too
 * big for a usual refund. Otherwise it could be either, so it counts as neither.
 */
function guessGroup(row) {
  const amount = num(row.amount);
  // The shop itself, even for money in: autoCategorize would call that income.
  const group = (matchKeyword(row.description) || autoCategorize(row.description, amount))?.group;
  if (amount <= 0 || !group || NON_SPEND_GROUPS.has(group)) return group;
  const text = row.description || '';
  if (/\b(refund(ed)?|return(ed)?|reversal|reversed|chargeback)\b/i.test(text)) return group;
  return amount >= 500 || /\b(salary|wages?|payroll|pay)\b/i.test(text) ? 'Income' : 'Unclear';
}

/**
 * The least monthly spending that looks like a full picture: a fifth of the
 * member's income, but never under $800 (when little or no income is recorded)
 * or over $3,000 (high earners can live on far less than they earn).
 */
const leastPlausible = (income) => Math.min(3000, Math.max(800, (0.2 * num(income)) / 12));

/**
 * Spending measured from about 90 days of transactions (rows from
 * db/transactions.js getCashFlowTransactions, splits already applied).
 * monthly: average monthly spending, or null when under four weeks are recorded
 *   or the records look incomplete: spending must show in three of every four
 *   weeks and come to a plausible amount (leastPlausible).
 * share: spending as a share of money coming in, or null unless about three
 * months are recorded and the pay and the spending are both visible.
 */
function spendingFacts(rows, { today = new Date(), income = 0 } = {}) {
  let spent = 0;
  let received = 0;
  let unseen = 0; // sent to accounts we can't see, where it may have been spent
  let first = Infinity;
  let last = -Infinity;
  const spentAt = [];
  for (const row of rows || []) {
    const cents = Math.round(num(row.amount) * 100);
    const at = new Date(row.post_date).getTime();
    if (!cents || row.status === 'pending' || !Number.isFinite(at)) continue;
    first = Math.min(first, at);
    last = Math.max(last, at);
    if (row.relationship_type === 'internal_transfer' || row.relationship_type === 'card_repayment') continue;
    const group = row.category_group || guessGroup(row);
    if (group === 'Unclear') continue;
    if (NON_SPEND_GROUPS.has(group)) {
      if (cents < 0 && group !== 'Savings & Investments') unseen -= cents;
      continue;
    }
    if (group === 'Income') received += cents;
    else {
      spent -= cents; // refunds in a spending group take spending down
      if (cents < 0) spentAt.push(at);
    }
  }
  // Records that stop more than a week ago are averaged up to where they stop,
  // so the days since the last import don't pass as days without spending.
  // An entry dated today in Sydney can be ahead of the clock in UTC.
  const end = today.getTime() - last > 7 * DAY ? last : Math.max(last, today.getTime());
  const days = Number.isFinite(first) ? Math.floor((end - first) / DAY) + 1 : 0;
  const weeks = new Set(spentAt.map((at) => Math.floor((end - at) / (7 * DAY))));
  const visible = spent > 0 && unseen <= 0.2 * Math.max(received, spent);
  const covered = weeks.size >= 0.75 * Math.floor(days / 7);
  const monthly = Math.round((spent / 100 / Math.max(1, days)) * (365.25 / 12));
  if (days < 28 || !visible || !covered || monthly < leastPlausible(income)) return { days, monthly: null, share: null };
  const payVisible = received > 0 && (received / 100 / days) * 365 >= 0.45 * num(income);
  return { days, monthly, share: days >= 75 && payVisible ? Math.round((spent / received) * 1000) / 1000 : null };
}

/** The overall monthly budget. Category budgets alone don't say what a member spends in total. */
function budgetTotal(budgets) {
  const overall = (Array.isArray(budgets) ? budgets : []).find((b) => !b.category_group);
  const total = num(overall && overall.monthly_amount);
  return total > 0 ? total : null;
}

/** Monthly expenses from the best source we have, and which one it was. */
function chooseExpenses({ spending, stated, budgets }) {
  const measured = spending && spending.monthly > 0 ? spending.monthly : null;
  // Well under what the member told us means some spending isn't in HelloMaal.
  if (measured && spending.days >= 75 && measured >= 0.6 * num(stated)) return { expenses: measured, source: 'transactions' };
  if (num(stated) > 0) return { expenses: num(stated), source: 'stated' };
  const budget = budgetTotal(budgets);
  if (budget) return { expenses: budget, source: 'budget' };
  if (measured) return { expenses: measured, source: 'transactions' };
  return { expenses: null, source: null };
}

/** A partner the member has now. Answers about a removed one stay stored. */
const hasPartner = (od) => !!(isObj(od) && ((isObj(od.partner) && od.partner.name) || od.partner_name));

/** Yes, no or null (not answered). */
const yesNo = (v) => (typeof v === 'boolean' ? v : null);

/**
 * The formula's facts from a merged profile. `score_detail` (accountDetail)
 * and `score_inputs` ({ expenses, expensesSource, spendShare, netWorthGrowth,
 * willSigned }) are added by services/financial-health.js; without them the
 * plain profile columns are used. `typed` is the part of net worth no account
 * holds, so accounts plus `typed` is the net worth every page shows.
 *
 * Accounts beat amounts typed into the Financial profile (cash_estimate,
 * debt_estimate, home_loan, home_value), which only fill a gap. An explicit $0
 * counts as an answer.
 */
function profileFacts(profile) {
  const p = profile || {};
  const od = isObj(p.onboarding_data) ? p.onboarding_data : {};
  const fp = isObj(od.financial_profile) ? od.financial_profile : {};
  const extra = isObj(p.score_inputs) ? p.score_inputs : {};
  const d = isObj(p.score_detail) ? p.score_detail : null;

  const statedAge = num(p.age) || AGE_BAND_MIDPOINTS[od.age_band];
  const age = statedAge > 0 ? Math.max(18, Math.min(100, Math.round(statedAge))) : null;
  const income = Math.max(0, num(p.annual_income));
  const status = od.employment_status || null;
  const working = status ? EMPLOYED.has(status) : age === null || age < formula.RETIREMENT_AGE;
  const couple = hasPartner(od);
  // Kept after a partner is removed, so it only counts while there is one.
  const partnerIncome = couple ? Math.max(0, num(fp.partner_annual_income)) : 0;

  // Debts. The merged total includes home loans and HECS-HELP recorded as
  // debts; the account detail keeps them apart, so each is counted once.
  const total = Math.max(0, num(p.total_debt));
  const recordedLoan = d ? d.homeLoan : Math.max(0, num(p.property_mortgage_balance));
  // A loan that could be the home's or an investment's is only topped up to the typed figure, so it is never counted twice.
  const typedLoan = (d ? d.ownHomeLoan : recordedLoan) <= 0 && fp.housing === 'mortgage' ? Math.max(0, num(fp.home_loan) - (d ? num(d.unplacedLoan) : 0)) : 0;
  const homeLoan = recordedLoan + typedLoan;
  const recordedProperty = Math.max(0, num(p.property_value));
  const owner = fp.housing === 'mortgage' || fp.housing === 'own_outright';
  // A home recorded at $0 has no value yet, so the typed one still counts.
  const typedHome = owner && !(d && d.homeRecorded && d.homeValue > 0) ? Math.max(0, num(fp.home_value)) : 0;
  // Without a recorded home, an older profile figure is the home itself, so the typed value replaces it.
  const property = !typedHome ? recordedProperty : typedHome + (d && d.anyProperty ? recordedProperty : 0);
  // Owning a home, or owing on one, without its value would count the loan but
  // not the home, so net worth waits for it. A renter's old loan has no home to value.
  const homeUnvalued = owner
    ? typedHome <= 0 && !(d && d.anyProperty ? d.homeValue > 0 : recordedProperty > 0) && !(fp.housing === 'own_outright' && fp.home_value === 0)
    : !fp.housing && homeLoan > 0 && (property <= 0 || !!(d && d.homeRecorded && d.homeValue <= 0 && d.ownHomeLoan > 0));
  // A HECS-HELP account answers instead of the typed balance (shared/debt-kind.mjs typedHecs).
  const hecs = d && d.hecsRecorded ? d.hecs : num(p.hecs_balance);
  const borrows = ['credit_card', 'bnpl', 'car_loan'].some((k) => fp[k] === true);
  const denied = ['credit_card', 'bnpl', 'car_loan'].every((k) => fp[k] === false);
  // "No" to every debt beats an older profile figure, never a recorded account.
  const recordedDebt = d && d.debtsRecorded ? d.debt : denied ? 0 : total;
  // A card account alone doesn't answer for a car loan or buy now, pay later.
  const cardsOnly = !!d && d.debt > 0 && d.debt <= d.cards;
  const debtsCovered = !!(d && d.debt > 0) && (!cardsOnly || (fp.car_loan === false && fp.bnpl === false));
  const estimate = !debtsCovered && borrows && typeof fp.debt_estimate === 'number' ? Math.max(0, fp.debt_estimate) : null;
  const typedDebt = estimate !== null && !(d && d.debt >= estimate && d.debt > 0) ? estimate : null;
  const otherDebt = typedDebt === null ? recordedDebt : typedDebt;
  const saysMore = (fp.car_loan === true && otherDebt <= 0) || (fp.bnpl === true && otherDebt <= 0 && typedDebt === null) || (fp.housing === 'mortgage' && homeLoan <= 0);
  const debtKnown = !saysMore && (otherDebt > 0 || homeLoan > 0 || denied || typedDebt !== null || !!(d && d.anyRecorded));

  const expenses = extra.expenses > 0 ? extra.expenses : num(p.monthly_expenses) > 0 ? num(p.monthly_expenses) : null;
  // A card balance of up to a month's spending may be paid off each month, so
  // only the rest counts as carried.
  const cards = d ? d.cards : 0;
  const cardCarried = Math.max(0, cards - (expenses || 0));

  const totalSuper = Math.max(0, num(p.super_balance));
  const cover = String(p.insurance_cover || 'none').toLowerCase();
  const fullCover = cover === 'full' || cover === 'comprehensive';
  const lifeAnswer = fp.life_cover === true || fp.tpd === true ? true : yesNo(fp.life_cover);
  // An overdrawn account is money owed, so a recorded total can be below $0.
  const recordedCash = d && d.cashRecorded ? num(p.cash_savings) : Math.max(0, num(p.cash_savings));
  const typedCash = typeof fp.cash_estimate === 'number' ? Math.max(0, fp.cash_estimate) : recordedCash || null;

  return {
    age, income, working, couple,
    noIncome: income <= 0 && !!status && !EMPLOYED.has(status),
    householdMoney: !!(d && d.householdMoney),
    partnerIncome,
    sharedIncome: d && d.partnerDebts ? partnerIncome : 0,
    rent: d ? d.rent : 0,
    dependants: num(od.dependants) || (fp.has_dependants === true ? 1 : 0),
    cash: d && d.cashRecorded ? recordedCash : typedCash,
    expenses, expensesSource: extra.expenses > 0 ? extra.expensesSource || null : expenses ? 'stated' : null,
    spendShare: extra.spendShare == null ? null : num(extra.spendShare),
    investments: Math.max(0, num(p.investment_portfolio)),
    property, homeUnvalued, other: Math.max(0, num(p.other_assets_total)),
    superBalance: totalSuper > 0 || (d && d.superRecorded) || fp.no_super === true ? totalSuper : null,
    // Self-employed people don't get employer super unless they told us a rate.
    sgRate: typeof fp.sg_rate === 'number' ? fp.sg_rate / 100 : status === 'self_employed' ? 0 : null,
    salarySacrifice: Math.max(0, num(fp.salary_sacrifice)), afterTaxSuper: Math.max(0, num(fp.personal_contributions)),
    // Repayments on typed amounts aren't known, so the formula estimates them.
    homeLoan, homeRepayments: d && !typedLoan ? d.homeRepayments : null, hecs, partnerHecs: d ? d.partnerHecs : 0,
    debt: debtKnown ? otherDebt : null, debtMissing: saysMore, debtsCovered, cardRecorded: cards > 0, cardCarried,
    debtRepayments: d && d.debtsRecorded && typedDebt === null ? d.debtRepayments : null, cardRows: d ? d.cardRows : [], cards,
    netWorthGrowth: extra.netWorthGrowth == null ? null : num(extra.netWorthGrowth),
    incomeProtection: fullCover || yesNo(fp.income_protection),
    lifeCover: fullCover || cover === 'partial' ? true : lifeAnswer,
    will: extra.willSigned === true || fp.will === true ? true : extra.willSigned === false ? false : yesNo(fp.will),
    attorney: yesNo(fp.epoa),
    typed: d ? {
      cash: d.cashRecorded ? 0 : typedCash || 0,
      investments: d.investmentsRecorded ? 0 : Math.max(0, num(p.investment_portfolio)),
      super: d.superRecorded ? 0 : totalSuper,
      home: typedHome || (d.anyProperty ? 0 : recordedProperty),
      // A loan on a home with no value yet would make net worth look far too low.
      homeLoan: homeUnvalued ? 0 : typedLoan,
      debt: Math.max(0, otherDebt - d.debt),
      hecs: d.hecsRecorded ? 0 : Math.max(0, num(p.hecs_balance)),
    } : null,
  };
}

/**
 * Change in net worth over the year, or null when the daily snapshots don't
 * cover what the member has now (they can lag a new account, or miss figures
 * typed into the profile). A fifth either way is allowed for price moves.
 */
function yearGrowth(year, netWorth) {
  if (!year || !Number.isFinite(year.now) || !Number.isFinite(year.then)) return null;
  if (Math.abs(year.now - netWorth) > Math.abs(netWorth) * 0.2) return null;
  return year.now - year.then;
}

module.exports = { hasPartner, accountDetail, cardRepayments, spendingFacts, budgetTotal, chooseExpenses, profileFacts, yearGrowth, EMPLOYED };
