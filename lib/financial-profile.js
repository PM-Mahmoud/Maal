'use strict';
// lib/financial-profile.js
// The Financial profile, part of Financial health: short sections the member
// fills in once. The HelloMaal Score, the steps and HelloMaal AI all read from
// it (lib/score-inputs.js, lib/health-steps.js, promptLines below).
//
// PURE: validation, mapping to storage, what is still missing and the read
// model. No DB. Storage is additive and schema-free: existing user_profiles
// columns (annual_income, super_balance, hecs_balance, monthly_expenses),
// existing onboarding_data keys (dependants, date_of_birth, partner,
// employment_status, tax_residency) and one onboarding_data key,
// `financial_profile`, for everything else. Covered by
// test/financial-profile.test.js.

const { EMPLOYMENT_STATUSES, TAX_RESIDENCIES, MAX_DEPENDANTS, validateProfileDetails } = require('./profile-details');
const { hasPartner, profileFacts } = require('./score-inputs');

const SECTIONS = ['dependants', 'income_tax', 'cash_spending', 'super_savings', 'debt_credit', 'insurance', 'estate', 'risk'];
// Sections saved through PUT /api/v1/financial-profile/:section. Risk is the
// questionnaire (routes/risk-profile.js), so it is never written here.
const EDITABLE = SECTIONS.filter((s) => s !== 'risk');

const HOUSING = ['rent', 'mortgage', 'own_outright', 'family', 'other'];
const MAX_MONEY = 100000000; // $100m: a typo guard, not a judgement.

const YES_NO = {
  income_tax: ['has_hecs'],
  super_savings: ['fhss', 'smsf'],
  debt_credit: ['credit_card', 'bnpl', 'car_loan'],
  insurance: ['life_cover', 'income_protection', 'tpd', 'private_hospital', 'home_contents'],
  estate: ['will', 'bdbn', 'epoa', 'enduring_guardian'],
};

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/** "$95,000" / "95k" / 95000 → 95000; '' or null → null; anything else, such as "1e5" → undefined (invalid). */
function parseMoney(v) {
  if (v === null || v === undefined || v === '') return null;
  const typed = /^(\d+\.?\d*|\.\d+)([km]?)$/i.exec(String(v).replace(/[$,\s]/g, ''));
  if (typeof v !== 'number' && !typed) return undefined;
  const n = typeof v === 'number' ? v : Number(typed[1]) * ({ k: 1e3, m: 1e6 }[typed[2].toLowerCase()] || 1);
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) return undefined;
  return Math.round(n * 100) / 100;
}

function parseBool(v) {
  if (v === true || v === false) return v;
  if (v === null || v === undefined || v === '') return null;
  if (v === 'yes' || v === 'true') return true;
  if (v === 'no' || v === 'false') return false;
  return undefined;
}

/** "4, 7" or [4, 7] → [4, 7]. Ages 0–30 (dependants can be adult children). */
function parseAges(v) {
  if (v === null || v === undefined || v === '') return [];
  const parts = Array.isArray(v) ? v : String(v).split(/[,\s]+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 30) return undefined;
    out.push(n);
  }
  return out.length > MAX_DEPENDANTS ? undefined : out;
}

/**
 * Validate one section's form. Returns
 *   { cols, top, fp, errors }
 * cols → user_profiles numeric columns, top → existing onboarding_data keys,
 * fp → fields merged into onboarding_data.financial_profile.
 */
function validateSection(section, input) {
  const p = isObj(input) ? input : {};
  const cols = {};
  const top = {};
  const fp = {};
  const errors = {};
  if (!EDITABLE.includes(section)) return { cols, top, fp, errors: { section: 'Unknown section.' } };

  const money = (key, target, label) => {
    if (!(key in p)) return;
    const n = parseMoney(p[key]);
    if (n === undefined) errors[key] = `Enter ${label} as a dollar amount.`;
    // A cleared column goes back to 0, its "not given" value; null would be ignored.
    else target[key] = n === null && target === cols ? 0 : n;
  };
  // A cleared or $0 amount also clears the older column it falls back to.
  const clears = (key, col) => { if (key in p && !fp[key] && !errors[key]) cols[col] = 0; };
  const yesNo = (key) => {
    if (!(key in p)) return;
    const b = parseBool(p[key]);
    if (b === undefined) errors[key] = 'Choose Yes or No.';
    else fp[key] = b;
  };

  if (section === 'dependants') {
    const has = parseBool(p.has_dependants);
    if (has === undefined) errors.has_dependants = 'Choose Yes or No.';
    else if (has === null) { /* not answered yet: the other answers still save */ }
    else if (!has) { fp.has_dependants = false; top.dependants = 0; fp.dependant_ages = []; }
    else {
      fp.has_dependants = true;
      const n = Number(p.count);
      if (!Number.isInteger(n) || n < 1 || n > MAX_DEPENDANTS) errors.count = `Enter a whole number from 1 to ${MAX_DEPENDANTS}.`;
      else top.dependants = n;
      const ages = parseAges(p.ages);
      if (ages === undefined) errors.ages = 'Enter ages as whole numbers, separated by commas.';
      else if (Number.isInteger(n) && ages.length > n) errors.ages = 'Enter one age for each dependant.';
      else fp.dependant_ages = ages;
    }
  }

  if (section === 'dependants') {
    if ('date_of_birth' in p) {
      const dob = validateProfileDetails({ date_of_birth: p.date_of_birth });
      Object.assign(errors, dob.errors);
      Object.assign(top, dob.details);
    }
    const hasPartner = parseBool(p.has_partner);
    if (hasPartner === undefined) errors.has_partner = 'Choose Yes or No.';
    else if (hasPartner === false) fp.has_partner = false;
    else if (hasPartner) {
      const added = validateProfileDetails({ partner: { name: p.partner_name } });
      if (added.errors.partner_name) errors.partner_name = added.errors.partner_name;
      else { top.partner = added.details.partner; fp.has_partner = true; }
    }
  }

  if (section === 'income_tax') {
    for (const key of ['employment_status', 'partner_employment_status']) {
      if (!(key in p)) continue;
      const v = p[key] == null ? '' : String(p[key]);
      if (!v) (key === 'employment_status' ? top : fp)[key] = null;
      else if (!EMPLOYMENT_STATUSES.includes(v)) errors[key] = 'Choose an employment status.';
      else (key === 'employment_status' ? top : fp)[key] = v;
    }
    money('annual_income', cols, 'your income');
    // $0 is an answer. The column can't tell it from "not given", so note it.
    if ('annual_income' in p && !errors.annual_income) fp.no_income = parseMoney(p.annual_income) === 0;
    money('partner_annual_income', fp, 'your partner’s income');
    if ('tax_residency' in p) {
      const v = p.tax_residency == null ? '' : String(p.tax_residency);
      if (!v) top.tax_residency = null;
      else if (!TAX_RESIDENCIES.includes(v)) errors.tax_residency = 'Choose a tax residency.';
      else top.tax_residency = v;
    }
    YES_NO.income_tax.forEach(yesNo);
    if (fp.has_hecs === false) cols.hecs_balance = 0;
    else money('hecs_balance', cols, 'your HECS-HELP balance');
  }

  if (section === 'cash_spending') {
    money('cash_estimate', fp, 'your cash and savings');
    clears('cash_estimate', 'cash_savings');
    money('monthly_expenses', cols, 'your monthly spending');
  }

  if (section === 'super_savings') {
    money('super_balance', cols, 'your super balance');
    if ('super_balance' in p && !errors.super_balance) fp.no_super = parseMoney(p.super_balance) === 0;
    if ('sg_rate' in p) {
      const raw = p.sg_rate;
      const n = raw === '' || raw == null ? null : Number(String(raw).replace(/%/g, ''));
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 30)) errors.sg_rate = 'Enter a percentage from 0 to 30.';
      else fp.sg_rate = n;
    }
    money('salary_sacrifice', fp, 'salary sacrifice');
    money('personal_contributions', fp, 'personal contributions');
    YES_NO.super_savings.forEach(yesNo);
  }

  if (section === 'debt_credit') {
    if ('housing' in p) {
      const v = p.housing == null ? '' : String(p.housing);
      if (!v) fp.housing = null;
      else if (!HOUSING.includes(v)) errors.housing = 'Choose an option.';
      else fp.housing = v;
    }
    YES_NO.debt_credit.forEach(yesNo);
    money('home_value', fp, 'what your home is worth');
    money('home_loan', fp, 'your home loan balance');
    money('debt_estimate', fp, 'what you owe');
    clears('home_value', 'property_value');
    clears('debt_estimate', 'total_debt');
    if (YES_NO.debt_credit.every((k) => fp[k] === false)) cols.total_debt = 0;
    // A loan without the home it paid for would make net worth look far too low.
    if (fp.home_loan > 0 && 'home_value' in p && !errors.home_value && !(fp.home_value > 0)) errors.home_value = 'Enter roughly what your home is worth.';
    if (fp.car_loan === true && fp.debt_estimate === 0) errors.debt_estimate = 'Include what’s left on your car loan.';
  }

  if (section === 'insurance') YES_NO.insurance.forEach(yesNo);
  if (section === 'estate') YES_NO.estate.forEach(yesNo);

  return { cols, top, fp, errors };
}

/**
 * Merge a validated section into the stored financial_profile object and mark
 * the section complete. Returns a new object (the stored one is not mutated).
 */
function mergeSection(stored, section, fp, nowIso) {
  const base = isObj(stored) ? stored : {};
  const completed = isObj(base.completed) ? base.completed : {};
  return { ...base, ...fp, completed: { ...completed, [section]: nowIso } };
}

/**
 * New amounts saved to the older columns (figures read from a Vault document)
 * replace the typed estimate for the same thing. Null when nothing changes.
 */
function replaceEstimates(stored, cols) {
  const pairs = { cash_savings: 'cash_estimate', property_value: 'home_value', total_debt: 'debt_estimate' };
  const stale = Object.keys(pairs).filter((col) => Number((cols || {})[col]) > 0 && isObj(stored) && typeof stored[pairs[col]] === 'number');
  const next = { ...(isObj(stored) ? stored : {}), ...Object.fromEntries(stale.map((col) => [pairs[col], null])) };
  // A debt on a statement also reopens three "No" answers.
  const denied = YES_NO.debt_credit.every((k) => next[k] === false);
  const reopened = denied && Number((cols || {}).total_debt) > 0;
  if (reopened) for (const k of YES_NO.debt_credit) next[k] = null;
  return stale.length || reopened ? next : null;
}

const recorded = (value, from) => ({ value, from });

/**
 * Figures HelloMaal already has from somewhere else, so the profile shows them
 * instead of asking (`editable` ones can still be replaced). `effective` is the merged profile from
 * services/financial-health.js; `from` is accounts, transactions, budget or will.
 */
function knownElsewhere(effective, will) {
  const e = effective || {};
  const d = isObj(e.score_detail) ? e.score_detail : {};
  const spending = isObj(e.score_inputs) ? e.score_inputs : {};
  const known = {};
  const facts = profileFacts(e);
  const cents = (v) => Math.round((Number(v) || 0) * 100) / 100;
  if (d.cashRecorded) known.cash_estimate = recorded(cents(e.cash_savings), 'accounts');
  if (d.superRecorded) known.super_balance = recorded(cents(e.super_balance), 'accounts');
  if (facts.debtsCovered) known.debt_estimate = recorded(cents(d.debt), 'accounts');
  if (d.ownHomeLoan > 0) known.home_loan = recorded(cents(d.ownHomeLoan), 'accounts');
  if (d.homeValue > 0) known.home_value = recorded(cents(d.homeValue), 'accounts');
  // Any HECS-HELP account answers the question, paid off or hidden too.
  if (d.hecsRecorded) known.hecs_balance = recorded(cents(d.hecs || d.ownHecs), 'accounts');
  if (spending.expenses > 0 && ['transactions', 'budget'].includes(spending.expensesSource)) {
    // They can still type a figure: some spending may not be in HelloMaal (chooseExpenses).
    known.monthly_expenses = { ...recorded(cents(spending.expenses), spending.expensesSource), editable: true };
  }
  if (will && will.status === 'signed') known.will = recorded(true, 'will');
  return known;
}

/**
 * The questions still open in each section, using the same facts as the score,
 * so a section is Done exactly when nothing it needs is missing. Questions that
 * only help HelloMaal AI are optional and never listed.
 */
function openQuestions(values, known, facts, { riskDone, partner, hasPartner }) {
  const v = values;
  const blank = (x) => x === null || x === undefined;
  const has = (key) => !!known[key];
  const list = (...pairs) => pairs.filter(([, open]) => open).map(([key]) => key);
  const debt = v.debt_credit;
  const borrows = debt.credit_card || debt.bnpl || debt.car_loan;
  const owner = debt.housing === 'mortgage' || debt.housing === 'own_outright';
  const debtsListed = has('debt_estimate');
  const owesWithoutIncome = facts.noIncome && Number(facts.debt) + facts.homeLoan > 0 && !(facts.partnerIncome > 0 || facts.rent > 0);
  const reliedOn = facts.dependants > 0 || facts.homeLoan > 0 || facts.couple;
  return {
    dependants: list(
      ['date_of_birth', facts.age === null], ['has_partner', !partner && hasPartner !== false],
      ['has_dependants', blank(v.dependants.has_dependants)], ['count', v.dependants.has_dependants === true && !v.dependants.count]),
    income_tax: list(
      ['employment_status', blank(v.income_tax.employment_status)],
      ['annual_income', blank(v.income_tax.annual_income) && !(facts.income > 0) && (!facts.noIncome || owesWithoutIncome)],
      ['partner_annual_income', !!partner && blank(v.income_tax.partner_annual_income)],
      ['has_hecs', blank(v.income_tax.has_hecs) && !has('hecs_balance')],
      ['hecs_balance', v.income_tax.has_hecs === true && !v.income_tax.hecs_balance && !has('hecs_balance')]),
    cash_spending: list(['cash_estimate', facts.cash === null], ['monthly_expenses', !(facts.expenses > 0)]),
    super_savings: list(['super_balance', facts.superBalance === null]),
    risk: riskDone ? [] : ['risk'],
    debt_credit: list(
      ['housing', blank(debt.housing)],
      ['home_value', owner && !has('home_value') && (blank(debt.home_value) || facts.homeUnvalued)],
      ['home_loan', debt.housing === 'mortgage' && !debt.home_loan && !has('home_loan')],
      ...['credit_card', 'bnpl', 'car_loan'].map((key) => [key, blank(debt[key]) && !debtsListed && !(key === 'credit_card' && facts.cardRecorded)]),
      ['debt_estimate', !!borrows && !debtsListed && (blank(debt.debt_estimate) || (debt.car_loan === true && !debt.debt_estimate))]),
    insurance: list(
      ['income_protection', facts.working && blank(facts.incomeProtection)],
      ['life_cover', reliedOn && blank(facts.lifeCover)]),
    estate: list(['will', blank(v.estate.will) && !has('will')], ['epoa', blank(v.estate.epoa)]),
  };
}

/**
 * Read model for the page: every section's values, what is already known from
 * accounts, and what is still open. The risk questions are optional and don't
 * count towards the total, because the score doesn't use them. Pass `effective` (services/
 * financial-health.js) so it agrees with the score.
 */
function readModel(row, { riskDone = false, riskLabel = null, effective = null, will = null } = {}) {
  const r = row || {};
  const od = isObj(r.onboarding_data) ? r.onboarding_data : {};
  const fp = isObj(od.financial_profile) ? od.financial_profile : {};
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const yes = (k) => (typeof fp[k] === 'boolean' ? fp[k] : null);
  const partner = isObj(od.partner) && od.partner.name ? { name: od.partner.name } : null;
  const values = {
    dependants: {
      date_of_birth: od.date_of_birth || null,
      has_partner: partner ? true : yes('has_partner'),
      has_dependants: typeof fp.has_dependants === 'boolean' ? fp.has_dependants
        : (Number.isInteger(od.dependants) ? od.dependants > 0 : null),
      count: Number.isInteger(od.dependants) && od.dependants > 0 ? od.dependants : null,
      ages: Array.isArray(fp.dependant_ages) ? fp.dependant_ages : [],
    },
    income_tax: {
      employment_status: od.employment_status || null,
      partner_employment_status: fp.partner_employment_status || null,
      annual_income: num(r.annual_income) || (fp.no_income === true ? 0 : null),
      partner_annual_income: num(fp.partner_annual_income),
      tax_residency: od.tax_residency || null,
      has_hecs: yes('has_hecs') ?? (num(r.hecs_balance) > 0 ? true : null),
      hecs_balance: num(r.hecs_balance) || null,
    },
    // Figures saved before this page asked for them sit in the older columns.
    cash_spending: { cash_estimate: num(fp.cash_estimate) ?? (num(r.cash_savings) || null), monthly_expenses: num(r.monthly_expenses) || null },
    super_savings: {
      super_balance: num(r.super_balance) || (fp.no_super === true ? 0 : null),
      sg_rate: typeof fp.sg_rate === 'number' ? fp.sg_rate : null,
      salary_sacrifice: num(fp.salary_sacrifice),
      personal_contributions: num(fp.personal_contributions),
      fhss: yes('fhss'),
      smsf: yes('smsf'),
    },
    risk: { label: riskLabel },
    debt_credit: {
      housing: HOUSING.includes(fp.housing) ? fp.housing : null,
      home_value: num(fp.home_value) ?? (num(r.property_value) || null), home_loan: num(fp.home_loan),
      credit_card: yes('credit_card'), bnpl: yes('bnpl'), car_loan: yes('car_loan'), debt_estimate: num(fp.debt_estimate) ?? (num(r.total_debt) || null),
    },
    insurance: Object.fromEntries(YES_NO.insurance.map((k) => [k, yes(k)])),
    estate: Object.fromEntries(YES_NO.estate.map((k) => [k, yes(k)])),
  };
  const known = knownElsewhere(effective, will);
  const missing = openQuestions(values, known, profileFacts(effective || r), { riskDone: !!riskDone, partner, hasPartner: values.dependants.has_partner });
  const done = Object.fromEntries(SECTIONS.map((s) => [s, missing[s].length === 0]));
  return {
    sections: SECTIONS,
    values,
    known,
    missing,
    missingCount: EDITABLE.reduce((n, s) => n + missing[s].length, 0),
    openByPart: openByPart(missing),
    done,
    completedCount: EDITABLE.filter((s) => done[s]).length,
    total: EDITABLE.length,
    partner,
  };
}

/**
 * Where each open question shows on Financial health: a part of the score, or
 * 'about' for what shapes every part. The risk questions aren't counted.
 */
const QUESTION_PART = { employment_status: 'about', home_value: 'wealth' };
const SECTION_PART = {
  dependants: 'about', income_tax: 'debt', cash_spending: 'savings', super_savings: 'super', debt_credit: 'debt', insurance: 'protection', estate: 'protection',
};
function openByPart(missing) {
  const out = { savings: 0, debt: 0, super: 0, wealth: 0, protection: 0, about: 0 };
  for (const s of EDITABLE) for (const key of missing[s]) out[QUESTION_PART[key] || SECTION_PART[s]] += 1;
  return out;
}

const EMPLOYMENT_LABELS = {
  full_time: 'employed full time', part_time: 'employed part time', casual: 'casual employee',
  self_employed: 'self-employed', contractor: 'contractor', unemployed: 'not currently working',
  retired: 'retired', student: 'student', home_duties: 'home duties or carer',
};
const HOUSING_LABELS = {
  rent: 'rents their home', mortgage: 'owns their home with a mortgage', own_outright: 'owns their home outright',
  family: 'lives with family', other: 'other housing arrangement',
};

/**
 * Short lines for the HelloMaal AI system prompt, from what the member chose
 * to share. Only answered questions appear; nothing is inferred.
 */
function promptLines(od) {
  const o = isObj(od) ? od : {};
  const fp = isObj(o.financial_profile) ? o.financial_profile : {};
  const lines = [];
  const aud = (n) => '$' + Math.round(Number(n)).toLocaleString('en-AU');
  const yn = (k, yes, no) => (fp[k] === true ? yes : fp[k] === false ? no : null);
  // Answers about a removed partner stay stored, but aren't true any more.
  const partnered = hasPartner(o);
  if (partnered) lines.push('- Has a partner');
  else if (fp.has_partner === false) lines.push('- No partner');
  if (fp.has_dependants === false) lines.push('- No dependants');
  else if (Number.isInteger(o.dependants) && o.dependants > 0) {
    const ages = Array.isArray(fp.dependant_ages) && fp.dependant_ages.length ? ` (ages ${fp.dependant_ages.join(', ')})` : '';
    lines.push(`- Dependants: ${o.dependants}${ages}`);
  }
  if (o.employment_status && EMPLOYMENT_LABELS[o.employment_status]) lines.push(`- Employment: ${EMPLOYMENT_LABELS[o.employment_status]}`);
  if (partnered && fp.partner_employment_status && EMPLOYMENT_LABELS[fp.partner_employment_status]) {
    lines.push(`- Partner's employment: ${EMPLOYMENT_LABELS[fp.partner_employment_status]}`);
  }
  if (partnered && typeof fp.partner_annual_income === 'number' && fp.partner_annual_income > 0) {
    lines.push(`- Partner's annual income before tax: ${aud(fp.partner_annual_income)}`);
  }
  const ph = yn('private_hospital', 'has private hospital cover', 'no private hospital cover');
  if (ph) lines.push(`- Health cover: ${ph}`);
  if (typeof fp.sg_rate === 'number') lines.push(`- Employer super guarantee: ${fp.sg_rate}% of salary`);
  if (typeof fp.salary_sacrifice === 'number' && fp.salary_sacrifice > 0) lines.push(`- Salary sacrifice to super: ${aud(fp.salary_sacrifice)} a year`);
  if (typeof fp.personal_contributions === 'number' && fp.personal_contributions > 0) {
    lines.push(`- Personal (after-tax) super contributions: ${aud(fp.personal_contributions)} a year`);
  }
  const fhss = yn('fhss', 'saving with the First Home Super Saver scheme', null);
  if (fhss) lines.push(`- ${fhss}`);
  const smsf = yn('smsf', 'has a self-managed super fund', null);
  if (smsf) lines.push(`- ${smsf}`);
  if (fp.housing && HOUSING_LABELS[fp.housing]) lines.push(`- Housing: ${HOUSING_LABELS[fp.housing]}`);
  // Typed estimates, used where no account is recorded.
  const estimate = (key, label) => { if (typeof fp[key] === 'number') lines.push(`- ${label} (their estimate; an account balance beats it): ${aud(fp[key])}`); };
  estimate('cash_estimate', 'Cash and savings');
  if (fp.housing === 'mortgage' || fp.housing === 'own_outright') estimate('home_value', 'Home value');
  if (fp.housing === 'mortgage') estimate('home_loan', 'Home loan');
  if (['credit_card', 'bnpl', 'car_loan'].some((k) => fp[k] === true)) estimate('debt_estimate', 'Owed on cards, buy now, pay later and loans');
  const credit = ['credit_card', 'bnpl', 'car_loan']
    .filter((k) => fp[k] === true)
    .map((k) => ({ credit_card: 'a credit card', bnpl: 'buy now, pay later', car_loan: 'a car loan' }[k]));
  if (credit.length) lines.push(`- Uses ${credit.join(', ')}`);
  const cover = YES_NO.insurance.filter((k) => fp[k] === true && k !== 'private_hospital')
    .map((k) => ({ life_cover: 'life', income_protection: 'income protection', tpd: 'TPD', home_contents: 'home and contents' }[k]));
  // From before the two health cover questions became one: extras or hospital, not known which.
  if (fp.private_health === true && !ph) cover.push('private health');
  if (cover.length) lines.push(`- Insurance held: ${cover.join(', ')}`);
  const estate = YES_NO.estate.filter((k) => fp[k] === true)
    .map((k) => ({ will: 'a valid will', bdbn: 'a binding death benefit nomination', epoa: 'an enduring power of attorney', enduring_guardian: 'an enduring guardian' }[k]));
  if (estate.length) lines.push(`- Estate planning in place: ${estate.join(', ')}`);
  // Risk profile questionnaire (Financial health › Financial profile,
  // routes/risk-profile.js): the band describes how they answered, so the AI
  // can explain things in context. It is never a recommendation.
  const risk = isObj(o.risk_profile) ? require('./risk-profile').toClient(o.risk_profile) : null;
  if (risk) lines.push(`- Risk profile from their questionnaire answers (describes their answers, not a recommendation): ${risk.label}`);
  return lines;
}

module.exports = {
  knownElsewhere, replaceEstimates,
  SECTIONS, EDITABLE, HOUSING, YES_NO,
  parseMoney, parseBool, parseAges, validateSection, mergeSection, readModel, promptLines,
};
