'use strict';
// lib/financial-profile.js
// Settings → Financial profile (Figma page 20, "2 of 7 complete"): seven short
// sections the member fills in so HelloMaal AI can personalise its answers.
//
// PURE: validation, mapping to storage and the read model. No DB. Storage is
// additive and schema-free: existing user_profiles columns (annual_income,
// super_balance, hecs_balance), existing onboarding_data keys (dependants,
// employment_status, tax_residency) and one new onboarding_data key,
// `financial_profile`, for everything else. Covered by
// test/financial-profile.test.js.

const { EMPLOYMENT_STATUSES, TAX_RESIDENCIES, MAX_DEPENDANTS } = require('./profile-details');

const SECTIONS = ['dependants', 'income_tax', 'super_savings', 'risk', 'debt_credit', 'insurance', 'estate'];
// Sections saved through PUT /api/v1/financial-profile/:section. Risk is the
// questionnaire (routes/risk-profile.js), so it is never written here.
const EDITABLE = SECTIONS.filter((s) => s !== 'risk');

const HOUSING = ['rent', 'mortgage', 'own_outright', 'family', 'other'];
const MAX_MONEY = 100000000; // $100m: a typo guard, not a judgement.

const YES_NO = {
  income_tax: ['private_hospital', 'has_hecs'],
  super_savings: ['fhss', 'smsf'],
  debt_credit: ['credit_card', 'bnpl', 'car_loan'],
  insurance: ['life_cover', 'income_protection', 'tpd', 'private_health', 'home_contents'],
  estate: ['will', 'bdbn', 'epoa', 'enduring_guardian'],
};

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/** "$95,000" / "95000" / 95000 → 95000; '' or null → null; NaN → undefined (invalid). */
function parseMoney(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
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
    else target[key] = n;
  };
  const yesNo = (key) => {
    if (!(key in p)) return;
    const b = parseBool(p[key]);
    if (b === undefined) errors[key] = 'Choose Yes or No.';
    else fp[key] = b;
  };

  if (section === 'dependants') {
    const has = parseBool(p.has_dependants);
    if (has === undefined || has === null) errors.has_dependants = 'Choose Yes or No.';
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

  if (section === 'income_tax') {
    for (const key of ['employment_status', 'partner_employment_status']) {
      if (!(key in p)) continue;
      const v = p[key] == null ? '' : String(p[key]);
      if (!v) (key === 'employment_status' ? top : fp)[key] = null;
      else if (!EMPLOYMENT_STATUSES.includes(v)) errors[key] = 'Choose an employment status.';
      else (key === 'employment_status' ? top : fp)[key] = v;
    }
    money('annual_income', cols, 'your income');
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

  if (section === 'super_savings') {
    money('super_balance', cols, 'your super balance');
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

/** Read model for the page: every section's values plus Done / Not started. */
function readModel(row, { riskDone = false, riskLabel = null } = {}) {
  const r = row || {};
  const od = isObj(r.onboarding_data) ? r.onboarding_data : {};
  const fp = isObj(od.financial_profile) ? od.financial_profile : {};
  const completed = isObj(fp.completed) ? fp.completed : {};
  const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const partner = isObj(od.partner) && od.partner.name ? { name: String(od.partner.name) } : null;
  const values = {
    dependants: {
      has_dependants: typeof fp.has_dependants === 'boolean' ? fp.has_dependants
        : (Number.isInteger(od.dependants) ? od.dependants > 0 : null),
      count: Number.isInteger(od.dependants) && od.dependants > 0 ? od.dependants : null,
      ages: Array.isArray(fp.dependant_ages) ? fp.dependant_ages : [],
    },
    income_tax: {
      employment_status: od.employment_status || null,
      partner_employment_status: fp.partner_employment_status || null,
      annual_income: num(r.annual_income) || null,
      partner_annual_income: num(fp.partner_annual_income),
      tax_residency: od.tax_residency || null,
      private_hospital: typeof fp.private_hospital === 'boolean' ? fp.private_hospital : null,
      has_hecs: typeof fp.has_hecs === 'boolean' ? fp.has_hecs : (num(r.hecs_balance) > 0 ? true : null),
      hecs_balance: num(r.hecs_balance) || null,
    },
    super_savings: {
      super_balance: num(r.super_balance) || null,
      sg_rate: typeof fp.sg_rate === 'number' ? fp.sg_rate : null,
      salary_sacrifice: num(fp.salary_sacrifice),
      personal_contributions: num(fp.personal_contributions),
      fhss: typeof fp.fhss === 'boolean' ? fp.fhss : null,
      smsf: typeof fp.smsf === 'boolean' ? fp.smsf : null,
    },
    risk: { label: riskLabel },
    debt_credit: {
      housing: HOUSING.includes(fp.housing) ? fp.housing : null,
      credit_card: typeof fp.credit_card === 'boolean' ? fp.credit_card : null,
      bnpl: typeof fp.bnpl === 'boolean' ? fp.bnpl : null,
      car_loan: typeof fp.car_loan === 'boolean' ? fp.car_loan : null,
    },
    insurance: Object.fromEntries(YES_NO.insurance.map((k) => [k, typeof fp[k] === 'boolean' ? fp[k] : null])),
    estate: Object.fromEntries(YES_NO.estate.map((k) => [k, typeof fp[k] === 'boolean' ? fp[k] : null])),
  };
  const done = Object.fromEntries(SECTIONS.map((s) => [s, s === 'risk' ? !!riskDone : !!completed[s]]));
  return {
    sections: SECTIONS,
    values,
    done,
    completedCount: SECTIONS.filter((s) => done[s]).length,
    total: SECTIONS.length,
    partner,
  };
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
  if (isObj(o.partner) && o.partner.name) lines.push('- Has a partner');
  if (fp.has_dependants === false) lines.push('- No dependants');
  else if (Number.isInteger(o.dependants) && o.dependants > 0) {
    const ages = Array.isArray(fp.dependant_ages) && fp.dependant_ages.length ? ` (ages ${fp.dependant_ages.join(', ')})` : '';
    lines.push(`- Dependants: ${o.dependants}${ages}`);
  }
  if (o.employment_status && EMPLOYMENT_LABELS[o.employment_status]) lines.push(`- Employment: ${EMPLOYMENT_LABELS[o.employment_status]}`);
  if (fp.partner_employment_status && EMPLOYMENT_LABELS[fp.partner_employment_status]) {
    lines.push(`- Partner's employment: ${EMPLOYMENT_LABELS[fp.partner_employment_status]}`);
  }
  if (typeof fp.partner_annual_income === 'number' && fp.partner_annual_income > 0) {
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
  const credit = ['credit_card', 'bnpl', 'car_loan']
    .filter((k) => fp[k] === true)
    .map((k) => ({ credit_card: 'a credit card', bnpl: 'buy now, pay later', car_loan: 'a car loan' }[k]));
  if (credit.length) lines.push(`- Uses ${credit.join(', ')}`);
  const cover = YES_NO.insurance.filter((k) => fp[k] === true)
    .map((k) => ({ life_cover: 'life', income_protection: 'income protection', tpd: 'TPD', private_health: 'private health', home_contents: 'home and contents' }[k]));
  if (cover.length) lines.push(`- Insurance held: ${cover.join(', ')}`);
  const estate = YES_NO.estate.filter((k) => fp[k] === true)
    .map((k) => ({ will: 'a valid will', bdbn: 'a binding death benefit nomination', epoa: 'an enduring power of attorney', enduring_guardian: 'an enduring guardian' }[k]));
  if (estate.length) lines.push(`- Estate planning in place: ${estate.join(', ')}`);
  // Risk profile questionnaire (Settings › Financial profile › Risk profile,
  // routes/risk-profile.js): the band describes how they answered, so the AI
  // can explain things in context. It is never a recommendation.
  const risk = isObj(o.risk_profile) ? require('./risk-profile').toClient(o.risk_profile) : null;
  if (risk) lines.push(`- Risk profile from their questionnaire answers (describes their answers, not a recommendation): ${risk.label}`);
  return lines;
}

module.exports = {
  SECTIONS, EDITABLE, HOUSING, YES_NO,
  parseMoney, parseBool, parseAges, validateSection, mergeSection, readModel, promptLines,
};
