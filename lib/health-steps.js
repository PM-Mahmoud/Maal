'use strict';
// lib/health-steps.js
// Financial health (Figma page 26, signed off 6 Dec): the Action plan's
// "steps to consider" and the HelloMaal Score's part checks, built from the
// member's own data. PURE: no DB, no network, no model. Every figure comes
// from the effective profile, the score (lib/maal-score.js), the Settings →
// Financial profile answers, the risk profile, investment rows and the FY
// constants passed in. Covered by test/health-steps.test.js.
//
// Wording rules: "steps to consider", never "we recommend" or advice. A step
// only shows "Up to +N points" when its part is in the score; N is the most
// that part can add (its headroom × weight), never a promise.

const { rankActions } = require('./recommendation-actions');

const PART_LABELS = { savings: 'Savings', debt: 'Debt', super: 'Super', wealth: 'Wealth trajectory', protection: 'Protection' };
const PART_ORDER = ['savings', 'debt', 'super', 'wealth', 'protection'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EMPLOYED = new Set(['full_time', 'part_time', 'casual', 'self_employed', 'contractor']);

// Growth-asset ranges commonly used to describe each risk profile (super
// fund standard risk descriptors). Shown as "typically", never as a rule.
const GROWTH_RANGES = {
  conservative: { min: 0, max: 40 },
  balanced: { min: 41, max: 70 },
  growth: { min: 71, max: 90 },
  'high-growth': { min: 91, max: 100 },
};

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function aud(n) { return '$' + Math.round(num(n)).toLocaleString('en-AU'); }
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

/** 'YYYY-MM-DD' for a Date in local calendar terms. */
function iso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Next 30 June on or after `today` (end of the current financial year). */
function eofy(today) {
  const y = today.getMonth() >= 6 ? today.getFullYear() + 1 : today.getFullYear();
  return new Date(y, 5, 30);
}
/** Next 1 June after `today` (HECS-HELP indexation date). */
function nextJune1(today) {
  const thisYear = new Date(today.getFullYear(), 5, 1);
  return today < thisYear ? thisYear : new Date(today.getFullYear() + 1, 5, 1);
}
function longDate(d) { return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; }
function fyLabel(today) {
  const start = today.getMonth() >= 6 ? today.getFullYear() : today.getFullYear() - 1;
  return `${start}–${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The most a part can add to the 0–100 score: (100 − part score) × weight. */
function partLift(score, key) {
  const pillar = (score && score.pillars || []).find((p) => p.key === key);
  if (!pillar) return null;
  const lift = Math.round((100 - clamp(num(pillar.score), 0, 100)) * num(pillar.weight));
  return lift > 0 ? lift : null;
}

function impactFromLift(lift, fallback) {
  if (lift == null) return fallback;
  if (lift >= 4) return 5;
  if (lift >= 2) return 4;
  return 3;
}

/**
 * Pull the inputs every builder needs out of the raw context.
 * ctx: { profile (effective user_profiles row), score, risk (lib/risk-profile
 * toClient) | null, investments: rows | [], will: { status } | null,
 * constants (lib/au-constants getConstants), today: Date, hecsRepayment(fn) }
 */
function facts(ctx) {
  const p = ctx.profile || {};
  const od = isObj(p.onboarding_data) ? p.onboarding_data : {};
  const fp = isObj(od.financial_profile) ? od.financial_profile : {};
  const rules = Object.fromEntries(((ctx.score && ctx.score.rules) || []).map((r) => [r.key, r]));
  const superRule = rules.super || {};
  const ageInput = superRule.inputs ? superRule.inputs.age : null;
  return {
    p, od, fp, rules,
    income: num(p.annual_income),
    cash: num(p.cash_savings),
    expenses: num(p.monthly_expenses),
    hecs: num(p.hecs_balance),
    debt: num(p.total_debt),
    superBal: num(p.super_balance),
    age: ageInput == null ? null : num(ageInput),
    employment: od.employment_status || null,
    today: ctx.today instanceof Date ? ctx.today : new Date(),
    c: ctx.constants || {},
  };
}

// ─── Steps ──────────────────────────────────────────────────────────────────

function step(def) {
  return {
    part: null, lift: null, due: null, rows: [], considerations: [], note: null, link: null, source: 'From your HelloMaal profile',
    impact: 3, urgency: 3, confidence: 4, effort: 2, metric: null, baseline: { value: null, unit: null }, target: null,
    ...def,
    source_key: `step:${def.key}`,
  };
}

function savingsSteps(f, score) {
  const r = f.rules.savings;
  if (!r || r.status !== 'attention') return [];
  const months = num(r.observed && r.observed.value);
  const lift = partLift(score, 'savings');
  return [step({
    key: 'savings-buffer', part: 'savings', category: 'savings', lift,
    title: 'Build your cash buffer towards six months of expenses',
    description: `Your cash covers about ${months} months of expenses. A buffer of three to six months helps with surprises like a job change or a big repair.`,
    about: `You have ${aud(f.cash)} in cash and spend about ${aud(f.expenses)} a month, so your cash covers about ${months} months.`,
    rows: [
      { label: 'Cash savings', value: f.cash, money: true },
      { label: 'Monthly expenses', value: f.expenses, money: true },
      { label: 'Months covered', text: `${months} months` },
      { label: 'Common target', text: '6 months' },
    ],
    considerations: [
      { title: 'Keep it separate', body: 'A separate account for your buffer makes it easier to leave alone.' },
      { title: 'Automate a monthly amount', body: 'A set transfer each payday builds the buffer without having to think about it.' },
      { title: 'Use your budget', body: 'Your budget shows what is left each month that could go to the buffer.' },
    ],
    link: { label: 'Open Budget', to: '/app/spending/budget' },
    impact: impactFromLift(lift, 4), urgency: months < 1 ? 5 : 4, confidence: 5, effort: 3,
    metric: 'savings', baseline: { value: months, unit: 'months' }, target: r.target || null,
    source: 'From your accounts and Financial profile',
  })];
}

function debtSteps(f, score, ctx) {
  const out = [];
  const r = f.rules.debt;
  const lift = partLift(score, 'debt');
  if (r && r.status === 'attention') {
    const pct = num(r.observed && r.observed.value);
    out.push(step({
      key: 'debt-load', part: 'debt', category: 'debt', lift,
      title: 'Reduce your effective debt load',
      description: `Your debts come to about ${pct}% of your annual income, with HECS-HELP counted at 30%. Below 35% is a common comfort range.`,
      about: `Commercial debt counts in full and HECS-HELP at 30%, because HECS-HELP repayments depend on your income.`,
      rows: [
        { label: 'Other debts', value: f.debt, money: true },
        { label: 'HECS-HELP balance', value: f.hecs, money: true },
        { label: 'Annual income', value: f.income, money: true },
        { label: 'Effective debt to income', text: `${pct}%` },
      ],
      considerations: [
        { title: 'Highest cost first', body: 'Paying extra on the debt with the highest rate usually saves the most.' },
        { title: 'Avoid new interest-bearing debt', body: 'New credit adds to the load this part of your score measures.' },
        { title: 'See a payoff timeline', body: 'Forecast shows how extra repayments change when each debt is cleared.' },
      ],
      link: { label: 'Open Forecast', to: '/app/forecast' },
      impact: impactFromLift(lift, 5), urgency: 4, confidence: 5, effort: 4,
      metric: 'debt', baseline: { value: pct, unit: 'percent' }, target: r.target || null,
      source: 'From your accounts and Financial profile',
    }));
  }
  if (f.hecs > 0 && f.income > 0 && typeof ctx.hecsRepayment === 'function') {
    const rep = ctx.hecsRepayment(f.income, f.hecs, f.today) || {};
    const due = nextJune1(f.today);
    const h = f.c.hecs || {};
    const rate = num(h.indexationRate);
    out.push(step({
      key: 'hecs-plan', part: 'debt', category: 'debt', lift,
      title: 'Plan your HECS-HELP repayments',
      description: `Your ${aud(f.hecs)} balance is indexed each 1 June. Knowing your repayment threshold helps you plan your take-home pay.`,
      about: `Compulsory repayments come out through your tax, based on your income. On ${aud(f.income)} a year, the estimated compulsory repayment is ${aud(rep.annualRepayment)} a year.`,
      rows: [
        { label: 'Balance', value: f.hecs, money: true },
        { label: 'Estimated yearly repayment', value: num(rep.annualRepayment), money: true },
        { label: 'Repayments start above', value: num(h.minThreshold), money: true, public: true },
        { label: 'Next indexation', text: longDate(due) },
      ],
      note: rate > 0 ? `The latest indexation was ${(rate * 100).toFixed(1)}%. Voluntary repayments made before 1 June are taken off before indexation is applied.` : null,
      considerations: [
        { title: 'Voluntary repayments', body: 'You can pay extra at any time through the ATO. Paying before 1 June avoids indexation on that amount.' },
        { title: 'Compare with other debts', body: 'HECS-HELP charges no interest, only indexation, so other debts often cost more.' },
        { title: 'Check your tax withholding', body: 'Tick the study and training loan box on your tax file number declaration so your employer withholds enough.' },
      ],
      link: { label: 'See your HECS-HELP account', to: '/app/accounts' },
      due: iso(due), impact: impactFromLift(lift, 3), urgency: due - f.today < 90 * 86400000 ? 4 : 2, confidence: 5, effort: 2,
      source: 'From your Financial profile',
    }));
  }
  return out;
}

function superSteps(f, score) {
  const out = [];
  const s = f.c.super || {};
  const cap = num(s.concessionalCap);
  const r = f.rules.super;
  const lift = partLift(score, 'super');
  if (f.income > 0 && cap > 0 && (f.age == null || f.age < 75)) {
    const sgPct = typeof f.fp.sg_rate === 'number' ? f.fp.sg_rate : num(s.sgRate) * 100;
    const employer = Math.round(f.income * sgPct / 100);
    const sacrifice = num(f.fp.salary_sacrifice);
    const added = employer + sacrifice;
    const room = cap - added;
    const due = eofy(f.today);
    const fy = fyLabel(f.today);
    const div293 = num(s.division293Threshold);
    const rows = [
      { label: 'Employer contributions (estimate)', value: employer, money: true },
      ...(sacrifice > 0 ? [{ label: 'Salary sacrifice', value: sacrifice, money: true }] : []),
      { label: `${fy} cap`, value: cap, money: true, public: true },
      { label: room >= 0 ? 'Room left' : 'Over the cap by', value: Math.abs(room), money: true },
      { label: 'Deadline', text: longDate(due) },
    ];
    const considerations = [
      { title: 'Salary sacrifice', body: 'Ask your employer to pay part of your pre-tax salary into super. It comes out before tax each pay.' },
      { title: 'Personal contributions', body: 'You can add money yourself and may be able to claim a tax deduction. Send your fund a notice of intent before you lodge your tax return.' },
      { title: 'Unused cap from earlier years', body: 'If your total super balance was under $500,000 on 30 June, you may be able to use unused cap amounts from the past five years.' },
    ];
    if (div293 > 0) considerations.push({ title: 'Higher incomes', body: `If your income and concessional contributions are over ${aud(div293)}, an extra 15% tax (Division 293) can apply.` });
    if (room >= 1000) {
      out.push(step({
        key: 'super-cap', part: 'super', category: 'super', lift,
        title: 'Your contributions are below this year’s concessional cap',
        description: `About ${aud(added)} goes to your super in concessional contributions in ${fy}. The cap is ${aud(cap)}, which leaves about ${aud(room)} of room before 30 June. Learn how salary sacrifice and personal contributions work.`,
        about: `Concessional contributions include your employer’s super guarantee and any salary sacrifice. We estimate yours from your income and a ${sgPct}% employer rate.`,
        rows, considerations,
        note: 'Concessional contributions are taxed at 15% in your fund, which is usually less than your marginal tax rate.',
        link: { label: 'Update your super details', to: '/app/settings/financial-profile', search: { section: 'super_savings' } },
        due: iso(due), impact: impactFromLift(lift, 4), urgency: 4, confidence: typeof f.fp.sg_rate === 'number' ? 4 : 3, effort: 3,
        source: 'Estimated from your income and Financial profile',
      }));
    } else if (room < 0) {
      out.push(step({
        key: 'super-over-cap', part: 'super', category: 'super', lift: null,
        title: 'Your contributions may be over this year’s concessional cap',
        description: `About ${aud(added)} goes to your super in concessional contributions in ${fy}, above the ${aud(cap)} cap. Amounts over the cap are taxed at your marginal rate.`,
        about: 'Concessional contributions include your employer’s super guarantee and any salary sacrifice.',
        rows, considerations,
        link: { label: 'Update your super details', to: '/app/settings/financial-profile', search: { section: 'super_savings' } },
        due: iso(due), impact: 4, urgency: 5, confidence: 3, effort: 2,
        source: 'Estimated from your income and Financial profile',
      }));
    }
  }
  if (r && r.status === 'attention' && !out.some((x) => x.key === 'super-cap')) {
    out.push(step({
      key: 'super-projection', part: 'super', category: 'super', lift,
      title: 'Your super is projected below a comfortable retirement',
      description: `Your super is projected to reach about ${aud(r.observed && r.observed.value)} by retirement, against a ${aud(r.target && r.target.value)} benchmark for a comfortable retirement.`,
      about: 'The benchmark is the ASFA comfortable retirement standard. The projection uses your balance, income and the super guarantee.',
      rows: [
        { label: 'Super balance', value: f.superBal, money: true },
        { label: 'Projected at retirement', value: num(r.observed && r.observed.value), money: true },
        { label: 'Comfortable benchmark', value: num(r.target && r.target.value), money: true, public: true },
      ],
      considerations: [
        { title: 'Check your fees', body: 'Fees come out of your balance every year, so small differences add up.' },
        { title: 'Extra contributions', body: 'Salary sacrifice and personal contributions grow your balance before retirement.' },
        { title: 'See it in Forecast', body: 'Forecast shows how your super grows to retirement.' },
      ],
      link: { label: 'Open Forecast', to: '/app/forecast' },
      impact: impactFromLift(lift, 4), urgency: 3, confidence: 4, effort: 3,
      metric: 'super', baseline: { value: num(r.observed && r.observed.value), unit: r.observed && r.observed.unit }, target: r.target || null,
      source: 'From your accounts and Financial profile',
    }));
  }
  return out;
}

function wealthSteps(f, score) {
  const r = f.rules.wealth;
  if (!r || r.status !== 'attention') return [];
  const lift = partLift(score, 'wealth');
  return [step({
    key: 'wealth-trajectory', part: 'wealth', category: 'wealth', lift,
    title: 'Grow your net worth towards your age benchmark',
    description: `Your net worth is ${aud(r.observed && r.observed.value)}, against a benchmark of ${aud(r.target && r.target.value)} for your age and income.`,
    about: 'The benchmark grows with your age and income. Net worth counts super, investments and property, less debts.',
    rows: [
      { label: 'Net worth', value: num(r.observed && r.observed.value), money: true },
      { label: 'Age benchmark', value: num(r.target && r.target.value), money: true },
    ],
    considerations: [
      { title: 'Set a goal', body: 'A goal with a monthly amount makes progress easy to track.' },
      { title: 'Pay down debt', body: 'Every dollar of debt repaid adds a dollar to net worth.' },
      { title: 'See the long view', body: 'Forecast shows where your net worth is heading.' },
    ],
    link: { label: 'Open Goals', to: '/app/goals' },
    impact: impactFromLift(lift, 4), urgency: 2, confidence: 3, effort: 4,
    metric: 'wealth', baseline: { value: num(r.observed && r.observed.value), unit: 'AUD net worth' }, target: r.target || null,
    source: 'From your accounts',
  })];
}

function protectionSteps(f, score) {
  const out = [];
  const lift = partLift(score, 'protection');
  const insuranceKeys = ['life_cover', 'income_protection', 'tpd', 'private_health', 'home_contents'];
  const answered = insuranceKeys.some((k) => typeof f.fp[k] === 'boolean');
  const working = !f.employment || EMPLOYED.has(f.employment);
  if (!answered) {
    out.push(step({
      key: 'data-insurance', part: 'protection', category: 'protection', lift,
      title: 'Add your insurance details',
      description: 'Tell HelloMaal which cover you hold, such as income protection, life cover and private health, so your Protection score reflects it.',
      about: 'Insurance makes up most of the Protection part of your score. Until you add it, we count it as no cover.',
      considerations: [
        { title: 'Cover through super', body: 'Many super funds include life, TPD and income protection cover. Your fund’s statement lists it.' },
      ],
      link: { label: 'Add insurance details', to: '/app/settings/financial-profile', search: { section: 'insurance' } },
      impact: impactFromLift(lift, 3), urgency: 3, confidence: 5, effort: 1,
      source: 'From your Financial profile',
    }));
  } else if (f.fp.income_protection === false && working) {
    out.push(step({
      key: 'income-protection', part: 'protection', category: 'protection', lift,
      title: 'Have you reviewed your income protection?',
      description: 'Income protection replaces part of your income if illness or injury stops you working. Check whether your super includes cover.',
      about: 'You told HelloMaal you don’t hold income protection. It usually pays up to 70% of your income after a waiting period.',
      considerations: [
        { title: 'Cover through super', body: 'Your super fund may include income protection. Premiums come out of your balance rather than your pay.' },
        { title: 'Waiting period', body: 'A longer waiting period lowers the premium. Your cash buffer can cover the wait.' },
        { title: 'Benefit period', body: 'This is how long payments last, for example two years or to age 65.' },
      ],
      link: { label: 'Update insurance details', to: '/app/settings/financial-profile', search: { section: 'insurance' } },
      impact: impactFromLift(lift, 4), urgency: 3, confidence: 4, effort: 2,
      source: 'From your Financial profile',
    }));
  }
  return out;
}

function investmentSteps(f, ctx) {
  const rows = Array.isArray(ctx.investments) ? ctx.investments.filter((r) => r && r.include_in_net_worth !== false) : [];
  const total = rows.reduce((a, r) => a + num(r.value), 0);
  if (total <= 0) return [];
  if (!ctx.risk || !ctx.risk.profile) {
    return [step({
      key: 'data-risk', category: 'investments',
      title: 'Take the risk profile questions',
      description: 'Six short questions show how much ups and downs you’re comfortable with, so HelloMaal can compare it with your investments.',
      about: 'Your risk profile is one of Conservative, Balanced, Growth or High Growth.',
      link: { label: 'Start the questions', to: '/app/settings/financial-profile', search: { section: 'risk' } },
      impact: 3, urgency: 2, confidence: 5, effort: 1,
      source: 'From your investments',
    })];
  }
  const range = GROWTH_RANGES[ctx.risk.profile];
  if (!range) return [];
  // Shares, ETFs, managed funds and crypto are counted as growth assets.
  const growth = rows.filter((r) => ['stock', 'shares', 'share', 'equity', 'etf', 'managed_fund', 'crypto'].includes(String(r.kind || '').toLowerCase()))
    .reduce((a, r) => a + num(r.value), 0);
  const pct = Math.round((growth / total) * 100);
  if (pct <= range.max) return [];
  const label = ctx.risk.label || ctx.risk.profile;
  return [step({
    key: 'investments-risk', category: 'investments',
    title: 'Your portfolio is more aggressive than your risk profile',
    description: `${pct}% of your ${aud(total)} portfolio is in growth assets, above the range for the ${label.toLowerCase()} risk profile you chose.`,
    about: `A ${label} mix typically holds about ${range.min}–${range.max}% in growth assets like shares, with the rest in defensive assets like bonds and cash.`,
    rows: [
      { label: 'Portfolio', value: total, money: true },
      { label: 'In growth assets', text: `${pct}%` },
      { label: `Typical for ${label}`, text: `${range.min}–${range.max}%` },
    ],
    note: 'HelloMaal counts shares, ETFs, managed funds and crypto as growth assets. Some ETFs and funds hold bonds or cash, so check what yours hold.',
    considerations: [
      { title: 'Revisit your risk profile', body: 'If you are comfortable with bigger swings, your answers may have changed.' },
      { title: 'New money', body: 'Directing new contributions to defensive assets shifts the mix without selling.' },
      { title: 'Super counts too', body: 'Your super’s investment option is part of your overall mix.' },
    ],
    link: { label: 'Open Investments', to: '/app/invest' },
    impact: 4, urgency: 2, confidence: 3, effort: 2,
    source: 'From your investments and risk profile',
  })];
}

function estateSteps(f, ctx) {
  const out = [];
  const willDone = f.fp.will === true || (ctx.will && ['created', 'signed'].includes(ctx.will.status));
  if (!willDone) {
    out.push(step({
      key: 'estate-will', category: 'estate',
      title: 'Do you have a will?',
      description: 'A will says who receives what you own and who looks after it. Without one, state law decides.',
      about: 'You haven’t recorded a will in HelloMaal yet. If you have one, mark it in your Financial profile.',
      considerations: [
        { title: 'Prepare one in HelloMaal', body: 'Estate planning (Beta) walks you through a will you print, sign and have witnessed.' },
        { title: 'Super is separate', body: 'Super doesn’t automatically follow your will. A binding death benefit nomination tells your fund who to pay.' },
      ],
      link: { label: 'Open Estate planning', to: '/app/services/estate-planning' },
      impact: 3, urgency: 2, confidence: 4, effort: 3,
      source: 'From your Financial profile',
    }));
  }
  if (f.fp.epoa !== true) {
    out.push(step({
      key: 'estate-epoa', category: 'estate',
      title: 'Who makes financial decisions for you if you can’t?',
      description: 'An enduring power of attorney lets someone you trust manage your money if you’re unable to. You haven’t recorded one in HelloMaal yet.',
      about: 'Each state has its own enduring power of attorney form, and it must be witnessed.',
      considerations: [
        { title: 'Choose someone you trust', body: 'Your attorney can pay bills and manage accounts for you.' },
        { title: 'Already have one?', body: 'Mark it in the Estate section of your Financial profile.' },
      ],
      link: { label: 'Update estate details', to: '/app/settings/financial-profile', search: { section: 'estate' } },
      impact: 3, urgency: 2, confidence: 4, effort: 3,
      source: 'From your Financial profile',
    }));
  }
  return out;
}

function dataSteps(f) {
  const out = [];
  if (f.income <= 0) {
    out.push(step({
      key: 'data-income', category: 'profile',
      title: 'Add your income',
      description: 'Your income lets HelloMaal check your debt, super and net worth against benchmarks instead of using fallbacks.',
      link: { label: 'Add income', to: '/app/settings/financial-profile', search: { section: 'income_tax' } },
      impact: 4, urgency: 3, confidence: 5, effort: 1, source: 'From your Financial profile',
    }));
  }
  if (f.age == null) {
    out.push(step({
      key: 'data-age', category: 'profile',
      title: 'Add your date of birth',
      description: 'Your age sets your super and net worth benchmarks.',
      link: { label: 'Add date of birth', to: '/app/settings/profile' },
      impact: 3, urgency: 3, confidence: 5, effort: 1, source: 'From your profile',
    }));
  }
  if (f.cash <= 0 || f.expenses <= 0) {
    out.push(step({
      key: 'data-cash', category: 'profile',
      title: f.cash <= 0 ? 'Add your bank accounts' : 'Add your monthly expenses',
      description: 'Your cash and monthly spending show how many months of expenses your savings cover.',
      link: f.cash <= 0 ? { label: 'Add an account', action: 'add-account' } : { label: 'Set a budget', to: '/app/spending/budget' },
      impact: 3, urgency: 3, confidence: 5, effort: 1, source: 'From your accounts',
    }));
  }
  return out;
}

/**
 * Every step that applies now, ranked, plus the source keys whose condition
 * has cleared (so open steps can close themselves as done).
 */
function buildSteps(ctx) {
  const f = facts(ctx);
  const score = ctx.score || {};
  const list = [
    ...savingsSteps(f, score), ...debtSteps(f, score, ctx), ...superSteps(f, score), ...wealthSteps(f, score),
    ...protectionSteps(f, score), ...investmentSteps(f, ctx), ...estateSteps(f, ctx), ...dataSteps(f),
  ];
  const ranked = rankActions(list).map((s) => ({ ...s, rank_score: s.rank_score }));
  const active = new Set(ranked.map((s) => s.source_key));
  const resolved = ALL_KEYS.filter((k) => !active.has(`step:${k}`) && canResolve(k, f, ctx)).map((k) => `step:${k}`);
  return { steps: ranked, resolved };
}

const ALL_KEYS = ['savings-buffer', 'debt-load', 'hecs-plan', 'super-cap', 'super-over-cap', 'super-projection', 'wealth-trajectory',
  'data-insurance', 'income-protection', 'data-risk', 'investments-risk', 'estate-will', 'estate-epoa', 'data-income', 'data-age', 'data-cash'];

/**
 * A missing step counts as done only when its condition is positively met,
 * not when data to check it disappeared.
 */
function canResolve(key, f, ctx) {
  const r = f.rules;
  switch (key) {
    case 'savings-buffer': return !!r.savings && r.savings.status === 'healthy';
    case 'debt-load': return !!r.debt && r.debt.status === 'healthy';
    case 'hecs-plan': return f.hecs <= 0 && f.fp.has_hecs === false;
    case 'super-projection': return !!r.super && r.super.status === 'healthy';
    case 'wealth-trajectory': return !!r.wealth && r.wealth.status === 'healthy';
    case 'data-insurance': return ['life_cover', 'income_protection', 'tpd', 'private_health', 'home_contents'].some((k) => typeof f.fp[k] === 'boolean');
    case 'income-protection': return f.fp.income_protection === true;
    case 'data-risk': return !!(ctx.risk && ctx.risk.profile);
    case 'estate-will': return f.fp.will === true || !!(ctx.will && ['created', 'signed'].includes(ctx.will.status));
    case 'estate-epoa': return f.fp.epoa === true;
    case 'data-income': return f.income > 0;
    case 'data-age': return f.age != null;
    case 'data-cash': return f.cash > 0 && f.expenses > 0;
    default: return false; // super cap steps reset each year; investments mix may drift back
  }
}

// ─── Part checks (Score factors) ───────────────────────────────────────────

function check(key, title, state, body) { return { key, title, state, body }; }

function partChecks(f, key) {
  const r = f.rules[key] || {};
  const status = r.status;
  const met = status === 'healthy' ? 'on_track' : status === 'attention' ? 'attention' : 'to_complete';
  switch (key) {
    case 'savings': return [
      f.cash > 0 ? check('cash', 'Cash savings added', 'on_track', `${aud(f.cash)} across your cash accounts.`)
        : check('cash', 'Cash savings needed', 'to_complete', 'Add your bank accounts so we can count your cash. Until then we use your investments.'),
      f.expenses > 0 ? check('expenses', 'Monthly expenses added', 'on_track', `About ${aud(f.expenses)} a month.`)
        : check('expenses', 'Monthly expenses needed', 'to_complete', 'Set a budget or add your expenses. Until then we estimate 55% of your income.'),
      check('buffer', 'Six months of expenses covered', met === 'to_complete' ? 'to_complete' : met, r.explanation || ''),
    ];
    case 'debt': return [
      f.income > 0 ? check('income', 'Income added', 'on_track', `${aud(f.income)} a year before tax.`)
        : check('income', 'Income needed', 'to_complete', 'Add your income in Financial profile to work out debt to income.'),
      check('dti', 'Effective debt below 35% of income', met, r.explanation || ''),
      f.hecs > 0 ? check('hecs', 'HECS-HELP counted at 30%', 'on_track', 'HECS-HELP repayments depend on your income, so it counts less than other debt.')
        : check('hecs', 'HECS-HELP', 'not_applicable', 'You have no HECS-HELP balance recorded.'),
    ];
    case 'super': return [
      f.income > 0 && f.age != null ? check('inputs', 'Income and age added', 'on_track', 'Used to project your super to retirement.')
        : check('inputs', 'Income and age needed', 'to_complete', 'Add your income and date of birth to project your super.'),
      typeof f.fp.sg_rate === 'number' ? check('sg', 'Employer contribution rate added', 'on_track', `${f.fp.sg_rate}% of your salary.`)
        : check('sg', 'Employer contribution rate needed', 'to_complete', `Add your employer’s super rate in Financial profile. We assume ${Math.round(num((f.c.super || {}).sgRate) * 100)}% until you do.`),
      check('projection', 'Projected super meets a comfortable retirement', met, r.explanation || ''),
      ...(f.age != null && f.age >= 67 ? [check('age', 'Projection', 'not_applicable', 'Super isn’t projected from age 67.')] : []),
    ];
    case 'wealth': return [
      f.income > 0 && f.age != null ? check('inputs', 'Income and age added', 'on_track', 'Used to set your age benchmark.')
        : check('inputs', 'Income and age needed', 'to_complete', 'Add your income and date of birth to set your benchmark.'),
      check('benchmark', 'Net worth meets your age benchmark', met, r.explanation || ''),
    ];
    case 'protection': {
      const i = (r.inputs || {});
      const insuranceKeys = ['life_cover', 'income_protection', 'tpd', 'private_health', 'home_contents'];
      const answered = insuranceKeys.some((k) => typeof f.fp[k] === 'boolean') || (i.insurance_cover && i.insurance_cover !== 'none');
      return [
        i.insurance_cover === 'full' || i.insurance_cover === 'comprehensive' ? check('cover', 'Income protection and life or TPD cover', 'on_track', 'Counts 50 of 100 Protection points.')
          : i.insurance_cover && i.insurance_cover !== 'none' ? check('cover', 'Some insurance cover', 'attention', 'Counts 25 of 50 points. Income protection with life or TPD cover counts in full.')
          : answered ? check('cover', 'Insurance cover', 'attention', 'You haven’t recorded income protection, life or TPD cover. This is worth up to 50 of 100 Protection points.')
          : check('cover', 'Insurance details needed', 'to_complete', 'Add your insurance in Financial profile. Until then we count no cover.'),
        i.private_health ? check('health', 'Private health cover', 'on_track', 'Counts 20 of 100 Protection points.')
          : check('health', 'Private health cover', answered ? 'attention' : 'to_complete', 'Private hospital cover counts 20 of 100 Protection points.'),
        i.retirement_age_set ? check('retire', 'Planned retirement age set', 'on_track', 'Counts 15 of 100 Protection points.')
          : check('retire', 'Planned retirement age needed', 'to_complete', 'Set the age you plan to retire. It counts 15 of 100 Protection points.'),
        i.onboarding_complete ? check('setup', 'HelloMaal set-up finished', 'on_track', 'Counts 15 of 100 Protection points.')
          : check('setup', 'Finish setting up HelloMaal', 'to_complete', 'Finishing set-up counts 15 of 100 Protection points.'),
      ];
    }
    default: return [];
  }
}

/** One plain-English line per part, from the same figures as the score. */
function partSummary(f, key, pillar) {
  const r = f.rules[key] || {};
  const v = Math.round(num(pillar && pillar.score));
  switch (key) {
    case 'savings': return r.status === 'needs_data' ? 'Add your cash and monthly expenses so this part uses your own figures.'
      : `Your cash covers about ${num(r.observed && r.observed.value)} months of expenses. Six months scores in full.`;
    case 'debt': return f.income <= 0 ? 'Add your income to work out your debt to income.'
      : `Your effective debt is ${num(r.observed && r.observed.value)}% of your income, with HECS-HELP counted at 30%. Below 35% is on track.`;
    case 'super': return r.status === 'needs_data' ? 'Add your income and date of birth to project your super.'
      : `Your super is projected to reach ${aud(r.observed && r.observed.value)} by retirement, against a ${aud(r.target && r.target.value)} benchmark.`;
    case 'wealth': return r.status === 'needs_data' ? 'Add your income and date of birth to set your benchmark.'
      : `Your net worth is ${aud(r.observed && r.observed.value)} against an age benchmark of ${aud(r.target && r.target.value)}.`;
    case 'protection': return `${v} of 100 Protection points: insurance, private health, a planned retirement age and finishing set-up.`;
    default: return '';
  }
}

/** Score parts in display order with lift, summary and checks. */
function buildParts(ctx) {
  const f = facts(ctx);
  const pillars = (ctx.score && ctx.score.pillars) || [];
  return PART_ORDER.map((key) => {
    const pillar = pillars.find((p) => p.key === key);
    if (!pillar) return null;
    return {
      key, label: PART_LABELS[key], score: Math.round(num(pillar.score)), weight: num(pillar.weight),
      lift: partLift(ctx.score, key), summary: partSummary(f, key, pillar), checks: partChecks(f, key),
    };
  }).filter(Boolean);
}

/** Score movement against the earliest recorded day within `days` (default 31). */
function scoreDelta(history, current, today, days = 31) {
  const list = Array.isArray(history) ? history : [];
  const from = new Date(today.getTime() - days * 86400000);
  const base = list.find((h) => new Date(h.at) >= from);
  if (!base || !Number.isFinite(Number(base.value))) return null;
  const delta = Math.round(num(current) - num(base.value));
  return { delta, since: String(base.at).slice(0, 10) };
}

module.exports = {
  buildSteps, buildParts, scoreDelta, partLift, GROWTH_RANGES, PART_LABELS, ALL_KEYS,
  _internal: { eofy, nextJune1, fyLabel, facts },
};
