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
// only shows "Up to +N points" when its part is in the score; N is how far the
// score would move if the member reached the step's target and nothing else
// changed (pointsFrom in lib/maal-score.js). Marking a step done adds nothing:
// only the member's figures and answers move the score.

const { rankActions } = require('./recommendation-actions');
const formula = require('./score-formula');
const { pointsFrom } = require('./maal-score');
const { profileFacts, cardRepayments } = require('./score-inputs');

const PART_LABELS = formula.LABELS;
const PART_ORDER = formula.PART_KEYS;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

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

/** The most a part can add to the score, from lib/maal-score.js. Null when nothing or not measured. */
function partLift(score, key) {
  const pillar = (score && score.pillars || []).find((p) => p.key === key);
  return (pillar && pillar.lift) || null;
}

/**
 * The facts once a member's debts meet the step's target: other debts at 30%
 * of a year's income or less, and all repayments at 30% or less. Other debts
 * come down first; a home loan's repayments only make up the rest. HECS-HELP
 * repayments are set by income, so they stay.
 */
function atDebtTarget(x, parts) {
  const { load, repayments, homeRepayments, hecsRepayments, household } = parts.debt;
  const other = repayments - homeRepayments - hecsRepayments;
  const limit = Math.max(0, 0.3 * household - hecsRepayments);
  const keep = Math.min(1, load > 0.3 ? 0.3 / load : 1, other > 0 ? Math.max(0, limit - homeRepayments) / other : 1);
  return {
    debt: num(x.debt) * keep, cardCarried: x.cardCarried * keep, debtRepayments: other * keep, homeRepayments: Math.min(homeRepayments, limit),
  };
}

/** The facts once the cards hold no more than a month of spending. */
function withCardsCleared(x) {
  const keep = x.cards > 0 ? (x.cards - x.cardCarried) / x.cards : 1;
  return {
    debt: x.debt - x.cardCarried, cardCarried: 0,
    ...(x.debtRepayments == null ? {} : { debtRepayments: x.debtRepayments - cardRepayments(x.cardRows, 1) + cardRepayments(x.cardRows, keep) }),
  };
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
  const today = ctx.today instanceof Date ? ctx.today : new Date();
  const x = profileFacts(p); // the same facts the score read
  return {
    p, od, fp, rules, x,
    /** Points the score would gain if these facts changed. */
    points: (change) => pointsFrom(p, change, { today }),
    detail: p.score_detail || {},
    income: x.income,
    cash: num(x.cash),
    expenses: num(x.expenses),
    hecs: x.hecs,
    superBal: num(x.superBalance),
    age: x.age,
    employment: od.employment_status || null,
    today,
    c: ctx.constants || {},
  };
}

// ─── Steps ──────────────────────────────────────────────────────────────────

function step(def) {
  return {
    // `ask` names what the step asks for when that can change. A step marked
    // done comes back only when its ask is different (db/recommendation-actions.js).
    ask: null, part: null, lift: null, due: null, rows: [], considerations: [], note: null, link: null, source: 'From your HelloMaal profile',
    impact: 3, urgency: 3, confidence: 4, effort: 2, metric: null, baseline: { value: null, unit: null }, target: null,
    ...def,
    source_key: `step:${def.key}`,
  };
}

function savingsSteps(f, score) {
  const r = f.rules.savings;
  if (!r || r.status !== 'attention') return [];
  const months = num(r.observed && r.observed.value);
  // The next milestone, so the points and the dollars are within reach.
  const goal = months < 1 ? 1 : months < 3 ? 3 : 6;
  const target = Math.round(goal * f.expenses);
  const gap = Math.max(0, target - f.cash);
  const lift = f.points({ cash: target });
  const goalText = goal === 1 ? 'one month' : goal === 3 ? 'three months' : 'six months';
  const shares = f.x.investments > 0 && months > f.cash / f.expenses + 0.05;
  return [step({
    key: 'savings-buffer', ask: `${goal} months`, part: 'savings', category: 'savings', lift,
    title: `Build your cash buffer to ${goalText} of expenses`,
    description: `You have about ${months} months of expenses within reach. Another ${aud(gap)} in cash would take you to ${goalText}, which helps with surprises like a job change or a big repair.`,
    about: `You have ${aud(f.cash)} in cash and spend about ${aud(f.expenses)} a month.${shares ? ' Shares count at half their value here, up to three months, because prices can be down when you need the money.' : ''}`,
    rows: [
      { label: 'Cash savings', value: f.cash, money: true },
      { label: 'Monthly expenses', value: f.expenses, money: true },
      { label: 'Months covered', text: `${months} months` },
      { label: 'Next milestone', text: `${goal} ${goal === 1 ? 'month' : 'months'}` },
      { label: 'Still to save', value: gap, money: true },
    ],
    considerations: [
      { title: 'Keep it separate', body: 'A separate account for your buffer makes it easier to leave alone.' },
      { title: 'Automate a monthly amount', body: 'A set transfer each payday builds the buffer without having to think about it.' },
      { title: 'Track it as a goal', body: 'An emergency fund goal shows how close you are.' },
    ],
    link: { label: 'Open Goals', to: '/app/goals' },
    impact: impactFromLift(lift, 4), urgency: months < 1 ? 5 : 4, confidence: 5, effort: 3,
    metric: 'savings', baseline: { value: months, unit: 'months' }, target: { operator: '>=', value: goal, unit: 'months' },
    source: 'From your accounts and spending',
  })];
}

function spendingSteps(f) {
  const share = f.x.spendShare;
  if (share == null || share <= 0.9 || f.rules.savings?.status === 'needs_data') return [];
  const pct = Math.round(share * 100);
  const lift = f.points({ spendShare: 0.8 });
  return [step({
    key: 'spending-share', part: 'savings', category: 'savings', lift,
    title: share > 1 ? 'You’re spending more than comes in' : 'Most of what comes in is being spent',
    description: `Over the last three months you spent about ${pct}% of the money that came in. Around 80% or less leaves room to save.`,
    about: 'Worked out from your transactions. Transfers between your own accounts are left out.',
    rows: [{ label: 'Spent from each dollar in', text: `${pct}%` }, { label: 'Leaves room to save', text: '80% or less' }],
    considerations: [
      { title: 'Start with the biggest category', body: 'Breakdown shows where most of the money goes each month.' },
      { title: 'Check recurring payments', body: 'Subscriptions you no longer use are a quick saving.' },
      { title: 'Set a budget', body: 'A monthly limit shows early when a month is running hot.' },
    ],
    link: { label: 'Open Budget', to: '/app/spending/budget' },
    impact: impactFromLift(lift, 4), urgency: share > 1 ? 5 : 3, confidence: 4, effort: 3,
    source: 'From your transactions',
  })];
}

function debtSteps(f, score, ctx) {
  const out = [];
  const r = f.rules.debt;
  const { cardCarried, debt, homeLoan } = f.x;
  const pct = num(r && r.observed && r.observed.value);
  if (r && r.status !== 'needs_data' && cardCarried >= 200) {
    const lift = f.points(withCardsCleared);
    out.push(step({
      key: 'card-balance', part: 'debt', category: 'debt', lift,
      title: 'Clear the card balance you’re carrying',
      description: `Your cards come to about ${aud(cardCarried)} more than a month of spending, so it looks like some of the balance carries over. Card debt usually costs the most.`,
      about: 'Card balances carried from month to month count 1.6 times other debt in your score, because research links them to more money stress than other loans.',
      rows: [
        { label: 'Looks carried over', value: cardCarried, money: true },
        { label: 'Other debts, cards included', value: debt, money: true },
      ],
      considerations: [
        { title: 'Pay it in full each month?', body: 'Then no interest builds up, and this step clears once the balance drops below a month of spending.' },
        { title: 'Highest cost first', body: 'Paying extra on the debt with the highest rate usually saves the most.' },
        { title: 'Finding it hard to keep up?', body: 'The National Debt Helpline (1800 007 007) is free and confidential.' },
      ],
      link: { label: 'Open Forecast', to: '/app/forecast' },
      impact: impactFromLift(lift, 5), urgency: 4, confidence: 4, effort: 3,
      source: 'From your accounts',
    }));
  }
  if (r && r.status === 'attention') {
    const lift = f.points(atDebtTarget);
    // The same income the score compared repayments with.
    const household = Math.max(0, f.income) + f.x.partnerIncome + f.x.rent;
    const shared = household > f.income;
    const hecsPaid = num((r.inputs || {}).hecs_help_repayments);
    out.push(step({
      key: 'debt-load', part: 'debt', category: 'debt', lift,
      title: 'Bring your debt repayments down',
      description: pct > 30
        ? `Your repayments take about ${pct}% of your ${shared ? 'household’s ' : ''}income. Above 30% is a common warning line.`
        : `Your debts, not counting a home loan or HECS-HELP, come to about ${num(r.other_debt_percent)}% of a year’s income. Under 30% is more comfortable.`,
      about: 'A home loan counts through its repayments, not its size. For HECS-HELP only the yearly repayment counts, because it depends on your income, not your balance.',
      rows: [
        { label: 'Other debts', value: num(debt), money: true },
        ...(homeLoan > 0 ? [{ label: 'Home loan', value: homeLoan, money: true }] : []),
        ...(hecsPaid > 0 ? [{ label: 'HECS-HELP repayments a year', value: hecsPaid, money: true }] : []),
        { label: shared ? 'Household income' : 'Annual income', value: household, money: true },
        { label: 'Repayments to income', text: `${pct}%` },
      ],
      considerations: [
        { title: 'Highest cost first', body: 'Paying extra on the debt with the highest rate usually saves the most.' },
        ...(homeLoan > 0 ? [{ title: 'Check your home loan rate', body: 'We assume 6% over 25 years until you add your rate in Accounts.' }] : []),
        { title: 'Avoid new interest-bearing debt', body: 'New credit adds to the repayments this part of your score measures.' },
        { title: 'See a payoff timeline', body: 'Forecast shows how extra repayments change when each debt is cleared.' },
      ],
      link: { label: 'Open Forecast', to: '/app/forecast' },
      impact: impactFromLift(lift, 5), urgency: 4, confidence: 5, effort: 4,
      metric: 'debt', baseline: { value: pct, unit: 'percent' }, target: r.target || null,
      source: 'From your accounts and answers',
    }));
  }
  if (f.hecs > 0 && f.income > 0 && typeof ctx.hecsRepayment === 'function') {
    // Worked out on income after the standard deduction, like the tax estimate on Home.
    const repaymentIncome = Math.max(0, f.income - num((f.c.standardDeduction || {}).amount));
    const rep = ctx.hecsRepayment(repaymentIncome, f.hecs, f.today) || {};
    const due = nextJune1(f.today);
    const h = f.c.hecs || {};
    const rate = num(h.indexationRate);
    out.push(step({
      key: 'hecs-plan', category: 'debt',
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
      due: iso(due), impact: 3, urgency: due - f.today < 90 * 86400000 ? 4 : 2, confidence: 5, effort: 2,
      source: 'From your answers',
    }));
  }
  return out;
}

/** This year's before-tax super contributions against the cap. Null without an income, or once contributions stop. */
function concessional(f) {
  const s = f.c.super || {};
  const cap = num(s.concessionalCap);
  if (!(f.income > 0) || cap <= 0 || f.age >= 75) return null;
  const sgPct = f.x.sgRate == null ? num(s.sgRate) * 100 : f.x.sgRate * 100;
  const employer = Math.round(f.income * sgPct / 100);
  const sacrifice = num(f.fp.salary_sacrifice);
  return { cap, sgPct, employer, sacrifice, added: employer + sacrifice, room: cap - employer - sacrifice };
}

function superSteps(f, score) {
  const out = [];
  const s = f.c.super || {};
  const r = f.rules.super;
  const paid = concessional(f);
  if (paid) {
    const { cap, sgPct, employer, sacrifice, added, room } = paid;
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
      const lift = f.points({ salarySacrifice: sacrifice + room });
      out.push(step({
        key: 'super-cap', part: 'super', category: 'super', lift,
        title: 'Your contributions are below this year’s concessional cap',
        description: `About ${aud(added)} goes to your super in concessional contributions in ${fy}. The cap is ${aud(cap)}, which leaves about ${aud(room)} of room before 30 June. Learn how salary sacrifice and personal contributions work.`,
        about: `Concessional contributions include your employer’s super guarantee and any salary sacrifice. We estimate yours from your income and a ${sgPct}% employer rate.`,
        rows, considerations,
        note: 'Concessional contributions are taxed at 15% in your fund, which is usually less than your marginal tax rate.',
        link: { label: 'Update your super details', to: '/app/financial-health', search: { edit: 'super_savings' } },
        due: iso(due), impact: impactFromLift(lift, 4), urgency: 4, confidence: typeof f.fp.sg_rate === 'number' ? 4 : 3, effort: 3,
        source: 'Estimated from your income and answers',
      }));
    } else if (room < 0) {
      out.push(step({
        key: 'super-over-cap', part: 'super', category: 'super', lift: null,
        title: 'Your contributions may be over this year’s concessional cap',
        description: `About ${aud(added)} goes to your super in concessional contributions in ${fy}, above the ${aud(cap)} cap. Amounts over the cap are taxed at your marginal rate.`,
        about: 'Concessional contributions include your employer’s super guarantee and any salary sacrifice.',
        rows, considerations,
        link: { label: 'Update your super details', to: '/app/financial-health', search: { edit: 'super_savings' } },
        due: iso(due), impact: 4, urgency: 5, confidence: 3, effort: 2,
        source: 'Estimated from your income and answers',
      }));
    }
  }
  if (r && r.status === 'attention' && !out.some((x) => x.key === 'super-cap')) {
    const lift = partLift(score, 'super');
    out.push(step({
      key: 'super-projection', part: 'super', category: 'super', lift,
      title: 'Your super is below a comfortable retirement',
      description: r.explanation,
      about: `The benchmark is the ASFA comfortable retirement standard${f.x.couple ? ', with the couple amount shared equally' : ''}, for people who own their home. Figures are in today’s dollars.`,
      rows: [
        { label: 'Super balance', value: f.superBal, money: true },
        ...(f.age < formula.RETIREMENT_AGE ? [{ label: 'Projected at 67', value: num(r.observed && r.observed.value), money: true }] : []),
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
      source: 'From your accounts and answers',
    }));
  }
  return out;
}

function wealthSteps(f, score) {
  const r = f.rules.wealth;
  if (!r || r.status !== 'attention') return [];
  const gap = num(r.target && r.target.value) - num(r.observed && r.observed.value);
  const lift = f.points({ other: f.x.other + gap });
  return [step({
    key: 'wealth-trajectory', part: 'wealth', category: 'wealth', lift,
    title: 'Grow your net worth towards the middle for your age',
    description: r.explanation,
    about: 'The middle comes from the Bureau of Statistics’ latest wealth survey (2019–20), brought to today’s prices. Net worth counts cash, super, investments and property, less everything you owe.',
    rows: [
      { label: 'Net worth', value: num(r.observed && r.observed.value), money: true },
      { label: 'Middle for your age', value: num(r.target && r.target.value), money: true, public: true },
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

/** The protection check with this key from the score's own list. */
function protectionCheck(f, key) { return ((f.rules.protection || {}).inputs || {})[key]; }

function protectionSteps(f) {
  const out = [];
  if (protectionCheck(f, 'income') === null || protectionCheck(f, 'life') === null) {
    out.push(step({
      key: 'data-insurance', part: 'protection', category: 'protection',
      title: 'Answer the insurance questions',
      description: 'Tell HelloMaal whether you hold income protection and life or disability cover, so your safety net can be part of your score.',
      about: 'Until you answer, this part is left out of your score. It doesn’t count against you.',
      considerations: [
        { title: 'Cover through super', body: 'Many super funds include life, TPD and income protection cover. Your fund’s statement lists it.' },
      ],
      link: { label: 'Add insurance details', to: '/app/financial-health', search: { edit: 'insurance' } },
      impact: 3, urgency: 3, confidence: 5, effort: 1,
      source: 'From your answers',
    }));
  }
  if (protectionCheck(f, 'income') === false) {
    const lift = f.points({ incomeProtection: true });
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
      link: { label: 'Update insurance details', to: '/app/financial-health', search: { edit: 'insurance' } },
      impact: impactFromLift(lift, 4), urgency: 3, confidence: 4, effort: 2,
      source: 'From your answers',
    }));
  }
  if (protectionCheck(f, 'life') === false) {
    const lift = f.points({ lifeCover: true });
    out.push(step({
      key: 'life-cover', part: 'protection', category: 'protection', lift,
      title: 'Have you reviewed your life and disability cover?',
      description: 'Someone relies on your income, or you have a home loan. Life and total and permanent disability (TPD) cover pay a lump sum if the worst happens. Check whether your super includes them.',
      about: 'You told HelloMaal you don’t hold life or TPD cover. This only counts when you have a partner, dependants or a home loan.',
      considerations: [
        { title: 'Cover through super', body: 'Most super funds include some life and TPD cover unless you opted out. Your statement shows the amount.' },
        { title: 'How much is enough', body: 'Think about the home loan, other debts and a few years of living costs for the people who rely on you.' },
        { title: 'Who it’s paid to', body: 'Cover inside super is paid through your fund, so check your death benefit nomination too.' },
      ],
      link: { label: 'Update insurance details', to: '/app/financial-health', search: { edit: 'insurance' } },
      impact: impactFromLift(lift, 4), urgency: 3, confidence: 4, effort: 2,
      source: 'From your answers',
    }));
  }
  return out;
}

/** The portfolio and its share in growth assets. Shares, ETFs, managed funds and crypto count as growth. */
function growthMix(ctx) {
  const rows = Array.isArray(ctx.investments) ? ctx.investments.filter((r) => r && r.include_in_net_worth !== false) : [];
  const total = rows.reduce((a, r) => a + num(r.value), 0);
  const growth = rows.filter((r) => ['stock', 'shares', 'share', 'equity', 'etf', 'managed_fund', 'crypto'].includes(String(r.kind || '').toLowerCase()))
    .reduce((a, r) => a + num(r.value), 0);
  return { total, pct: total > 0 ? Math.round((growth / total) * 100) : 0, range: GROWTH_RANGES[ctx.risk && ctx.risk.profile] };
}

function investmentSteps(f, ctx) {
  const { total, pct, range } = growthMix(ctx);
  if (total <= 0) return [];
  if (!ctx.risk || !ctx.risk.profile) {
    return [step({
      key: 'data-risk', category: 'investments',
      title: 'Take the risk profile questions',
      description: 'Six short questions show how much ups and downs you’re comfortable with, so HelloMaal can compare it with your investments.',
      about: 'Your risk profile is one of Conservative, Balanced, Growth or High Growth.',
      link: { label: 'Start the questions', to: '/app/financial-health', search: { edit: 'risk' } },
      impact: 3, urgency: 2, confidence: 5, effort: 1,
      source: 'From your investments',
    })];
  }
  if (!range || pct <= range.max) return [];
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

function willDone(f, ctx) { return f.x.will === true || (!!ctx.will && ctx.will.status === 'signed'); }

function estateSteps(f, ctx) {
  const out = [];
  const toSign = !!ctx.will && ctx.will.status === 'created';
  if (!willDone(f, ctx)) {
    const unanswered = f.x.will === null;
    const lift = unanswered ? null : f.points({ will: true });
    out.push(step({
      key: 'estate-will', ask: toSign ? 'sign' : 'have', part: 'protection', category: 'estate', lift,
      title: toSign ? 'Sign your will to make it count' : 'Do you have a will?',
      description: 'A will says who receives what you own and who looks after it. Without one, state law decides.',
      about: toSign ? 'Your will is ready, but it isn’t valid until you sign it in front of two adult witnesses. Mark it as signed in Estate planning.'
        : 'You haven’t recorded a signed will in HelloMaal yet. If you have one, mark it under Safety net.',
      considerations: [
        { title: 'Prepare one in HelloMaal', body: 'Estate planning (Beta) walks you through a will you print, sign and have witnessed.' },
        { title: 'Super is separate', body: 'Super doesn’t automatically follow your will. A binding death benefit nomination tells your fund who to pay.' },
      ],
      link: unanswered ? { label: 'Answer now', to: '/app/financial-health', search: { edit: 'estate' } }
        : { label: 'Open Estate planning', to: '/app/services/estate-planning' },
      impact: impactFromLift(lift, 3), urgency: toSign ? 4 : 2, confidence: 4, effort: 3,
      source: 'From your answers',
    }));
  }
  if (f.x.attorney !== true) {
    const lift = f.x.attorney === null ? null : f.points({ attorney: true });
    out.push(step({
      key: 'estate-epoa', part: 'protection', category: 'estate', lift,
      title: 'Who makes financial decisions for you if you can’t?',
      description: 'An enduring power of attorney lets someone you trust manage your money if you’re unable to. You haven’t recorded one in HelloMaal yet.',
      about: 'Each state has its own enduring power of attorney form, and it must be witnessed.',
      considerations: [
        { title: 'Choose someone you trust', body: 'Your attorney can pay bills and manage accounts for you.' },
        { title: 'Already have one?', body: 'Mark it under Safety net.' },
      ],
      link: { label: 'Update estate details', to: '/app/financial-health', search: { edit: 'estate' } },
      impact: impactFromLift(lift, 3), urgency: 2, confidence: 4, effort: 3,
      source: 'From your answers',
    }));
  }
  return out;
}

function dataSteps(f) {
  const out = [];
  const owesWithoutIncome = f.x.noIncome && f.rules.debt?.status === 'needs_data' && num(f.x.debt) + f.x.homeLoan > 0;
  if (f.income <= 0 && (!f.x.noIncome || owesWithoutIncome)) {
    out.push(step({
      key: 'data-income', category: 'profile',
      title: 'Add your income',
      description: owesWithoutIncome ? 'You have debts but no income recorded. Add any income, such as a pension, or your partner’s, so HelloMaal can compare them.'
        : 'Your income lets HelloMaal check your debts and super. Without it, those parts are left out of your score.',
      link: { label: 'Add income', to: '/app/financial-health', search: { edit: 'income_tax' } },
      impact: 4, urgency: 3, confidence: 5, effort: 1, source: 'From your answers',
    }));
  }
  if (f.age == null) {
    out.push(step({
      key: 'data-age', category: 'profile',
      title: 'Add your date of birth',
      description: 'Your age sets your super and net worth benchmarks. Without it, those parts are left out of your score.',
      link: { label: 'Add date of birth', to: '/app/financial-health', search: { edit: 'dependants' } },
      impact: 3, urgency: 3, confidence: 5, effort: 1, source: 'From your profile',
    }));
  }
  if (f.x.debt === null) {
    out.push(step({
      key: 'data-debt', ask: f.x.debtMissing ? 'loan' : 'owed', category: 'profile',
      title: f.x.debtMissing ? 'Add the loan you told us about' : 'Tell us what you owe',
      description: f.x.debtMissing ? 'You said you have a loan, but not how much is left. Add the amount so your score is right.'
        : 'Add your debts, or tell us you have none. HelloMaal doesn’t guess, so there’s no score until we know.',
      link: { label: f.x.debtMissing ? 'Add the amount' : 'Answer now', to: '/app/financial-health', search: { edit: 'debt_credit' } },
      impact: 5, urgency: 4, confidence: 5, effort: 1, source: 'From your answers',
    }));
  }
  if (f.x.cash === null || !(f.x.expenses > 0)) {
    out.push(step({
      key: 'data-cash', ask: f.x.cash === null ? 'accounts' : 'expenses', category: 'profile',
      title: f.x.cash === null ? 'Add your cash and savings' : 'Add your monthly expenses',
      description: 'Your cash and monthly spending show how many months of expenses you could cover. It’s the biggest part of your score.',
      link: { label: f.x.cash === null ? 'Add my cash' : 'Add my expenses', to: '/app/financial-health', search: { edit: 'cash_spending' } },
      impact: 5, urgency: 3, confidence: 5, effort: 1, source: 'From your accounts',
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
    ...savingsSteps(f, score), ...spendingSteps(f), ...debtSteps(f, score, ctx), ...superSteps(f, score), ...wealthSteps(f, score),
    ...protectionSteps(f), ...investmentSteps(f, ctx), ...estateSteps(f, ctx), ...dataSteps(f),
  ];
  const ranked = rankActions(list).map((s) => ({ ...s, rank_score: s.rank_score }));
  const active = new Set(ranked.map((s) => s.source_key));
  const resolved = ALL_KEYS.filter((k) => !active.has(`step:${k}`) && canResolve(k, f, ctx)).map((k) => `step:${k}`);
  // Open steps that no longer apply to this member, such as income protection
  // once they retire. They aren't done, so they close quietly.
  const cleared = ALL_KEYS.filter((k) => !active.has(`step:${k}`) && !resolved.includes(`step:${k}`) && noLongerApplies(k, f, ctx)).map((k) => `step:${k}`);
  return { steps: ranked, resolved, cleared };
}

const ALL_KEYS = ['savings-buffer', 'spending-share', 'card-balance', 'debt-load', 'life-cover', 'data-debt', 'hecs-plan', 'super-cap', 'super-over-cap', 'super-projection', 'wealth-trajectory',
  'data-insurance', 'income-protection', 'data-risk', 'investments-risk', 'estate-will', 'estate-epoa', 'data-income', 'data-age', 'data-cash'];

/**
 * A missing step counts as done only when its condition is positively met,
 * not when data to check it disappeared.
 */
function canResolve(key, f, ctx) {
  const r = f.rules;
  switch (key) {
    case 'savings-buffer': return !!r.savings && r.savings.status === 'healthy';
    case 'spending-share': return f.x.spendShare != null && f.x.spendShare <= 0.9;
    case 'card-balance': return !!r.debt && r.debt.status !== 'needs_data' && f.x.cardCarried < 200;
    case 'life-cover': return f.x.lifeCover === true;
    case 'data-debt': return f.x.debt !== null;
    case 'debt-load': return !!r.debt && r.debt.status === 'healthy';
    // An account paid down to $0 answers it, but a hidden one doesn't.
    case 'hecs-plan': return f.hecs <= 0 && (f.detail.hecsRecorded ? f.detail.ownHecs <= 0 : f.fp.has_hecs === false);
    case 'super-cap': { const c = concessional(f); return !!c && c.room >= 0 && c.room < 1000; }
    case 'super-over-cap': { const c = concessional(f); return !!c && c.room >= 0; }
    case 'super-projection': return !!r.super && r.super.status === 'healthy';
    case 'wealth-trajectory': return !!r.wealth && r.wealth.status === 'healthy';
    case 'data-insurance': return typeof f.x.incomeProtection === 'boolean' && typeof f.x.lifeCover === 'boolean';
    case 'income-protection': return f.x.incomeProtection === true;
    case 'data-risk': return !!(ctx.risk && ctx.risk.profile);
    case 'investments-risk': { const m = growthMix(ctx); return m.total > 0 && !!m.range && m.pct <= m.range.max; }
    case 'estate-will': return willDone(f, ctx);
    case 'estate-epoa': return f.x.attorney === true;
    case 'data-income': return f.income > 0;
    case 'data-age': return f.age != null;
    case 'data-cash': return f.x.cash !== null && f.x.expenses > 0;
    default: return false;
  }
}

function noLongerApplies(key, f, ctx) {
  switch (key) {
    case 'investments-risk': return growthMix(ctx).total <= 0;
    case 'hecs-plan': return f.x.noIncome || f.hecs <= 0;
    // The other cap step is the true one now, or no contributions are going in.
    case 'super-cap': case 'super-over-cap': return f.x.noIncome || f.age >= 75 || !!concessional(f);
    case 'income-protection': return protectionCheck(f, 'income') === 'not_applicable';
    case 'life-cover': return protectionCheck(f, 'life') === 'not_applicable';
    // Reached only when no question that still applies is unanswered.
    case 'data-insurance': return protectionCheck(f, 'income') !== undefined;
    case 'data-income': return f.x.noIncome;
    default: return false;
  }
}

// ─── Part checks (Score factors) ───────────────────────────────────────────

function check(key, title, state, body) { return { key, title, state, body }; }

const SPENDING_FROM = { transactions: 'From your last three months of transactions', budget: 'From your monthly budget' };

/** How the part measures up against its targets. The figures behind it are in partInputs. */
function partChecks(f, key) {
  const r = f.rules[key] || {};
  const x = f.x;
  if (r.status === 'needs_data') return [];
  const met = r.status === 'healthy' ? 'on_track' : 'attention';
  switch (key) {
    case 'savings': return [
      check('buffer', 'Six months of expenses covered', met, r.explanation || ''),
      ...(x.spendShare == null ? [] : [check('spending', 'Spending 80% or less of what comes in', x.spendShare <= 0.8 ? 'on_track' : 'attention',
        `About ${Math.round(x.spendShare * 100)}% over the last three months, from your transactions.`)]),
    ];
    case 'debt': return [
      check('repayments', 'Repayments under 30% of income', num(r.observed && r.observed.value) <= 30 ? 'on_track' : 'attention', r.explanation || ''),
      ...(x.cardCarried >= 200 ? [check('cards', 'Card balance paid off each month', 'attention', `About ${aud(x.cardCarried)} looks carried over. Carried card debt counts 1.6 times other debt.`)] : []),
    ];
    case 'super': return [check('projection', 'On track for a comfortable retirement', met, r.explanation || '')];
    case 'wealth': return [
      check('benchmark', 'Net worth at or above the middle for your age', met, r.explanation || ''),
      ...(x.netWorthGrowth == null ? [] : [check('growth', 'Net worth grew over the last year', x.netWorthGrowth > 0 ? 'on_track' : 'attention',
        `It changed by ${x.netWorthGrowth < 0 ? '−' : ''}${aud(Math.abs(x.netWorthGrowth))} in 12 months, across the same accounts.`)]),
    ];
    default: return []; // The safety net is its four answers, which are inputs
  }
}

/**
 * The figures and answers a part is worked out from, so members can see and
 * change what is behind the number. `edit` is the section of answers
 * that holds it, or 'accounts'. `needed` marks one the part can't do without.
 */
function partInputs(f, key) {
  const x = f.x;
  const n = (v) => (v === null || v === undefined ? null : num(v));
  const item = (k, label, edit, value, over = {}) => ({ key: k, label, edit, value, text: null, note: null, needed: false, ...over });
  const amount = (k, label, edit, value, over = {}) => item(k, label, edit, n(value), { needed: value === null, ...over });
  const homeOwner = f.fp.housing === 'mortgage' || f.fp.housing === 'own_outright';
  const d = isObj(f.p.score_detail) ? f.p.score_detail : {};
  // Figures from Accounts change there. The profile only asks owners about their home.
  const propertyAt = d.anyProperty && !x.homeUnvalued && !(homeOwner && !(d.homeValue > 0)) ? 'accounts' : 'debt_credit';
  const loanAt = d.homeLoan > 0 && !(homeOwner && !(d.ownHomeLoan > 0)) ? 'accounts' : 'debt_credit';
  const cash = amount('cash', 'Cash and savings', 'cash_spending', x.cash);
  const income = amount('income', 'Income a year, before tax', 'income_tax', f.income > 0 || x.noIncome ? f.income : null);
  const owesNothingElse = ['credit_card', 'bnpl', 'car_loan'].every((k) => f.fp[k] === false);
  const housing = item('housing', 'Your home', 'debt_credit', null, { text: HOUSING_TEXT[f.fp.housing] || null });
  const superBalance = amount('super', 'Super balance', 'super_savings', x.superBalance);
  const age = item('age', 'Age', 'dependants', null, { text: x.age === null ? null : String(x.age), needed: x.age === null });
  const investments = item('investments', 'Shares and other investments', 'accounts', x.investments > 0 ? x.investments : null);
  const owed = amount('owed', 'Cards and other loans', 'debt_credit', x.debt === null && owesNothingElse ? 0 : x.debt);
  // Null until the income is known, which isn't the same as nothing due.
  const hecsYearly = ((f.rules.debt || {}).inputs || {}).hecs_help_repayments ?? null;
  const hecsRepaid = item('hecs_repayments', 'HECS-HELP repayments a year', 'income_tax', hecsYearly > 0 ? hecsYearly : null,
    hecsYearly === null ? { note: 'Worked out from your income' } : hecsYearly > 0 ? { note: x.partnerHecs > 0 ? 'Estimated from your incomes' : 'Estimated from your income' } : { text: 'None', note: 'Starts once you earn enough' });
  const homeLoan = homeOwner || x.homeLoan > 0
    ? [amount('home_loan', homeOwner ? 'Home and property loans' : 'Property loans', loanAt, x.homeLoan > 0 || f.fp.housing !== 'mortgage' ? x.homeLoan : null)] : [];
  const extraSuper = [
    item('sacrifice', 'Salary sacrifice a year', 'super_savings', typeof f.fp.salary_sacrifice === 'number' ? f.fp.salary_sacrifice : null),
    item('personal', 'After-tax contributions a year', 'super_savings', typeof f.fp.personal_contributions === 'number' ? f.fp.personal_contributions : null),
    item('other_super', 'Other super', 'super_savings', null, { text: held(f.fp, { fhss: 'First Home Super Saver', smsf: 'Self-managed fund' }) }),
  ];
  switch (key) {
    case 'savings': return [
      cash, amount('expenses', 'Spending a month', 'cash_spending', f.expenses > 0 ? f.expenses : null, { note: SPENDING_FROM[x.expensesSource] || null }), investments,
    ];
    case 'debt': return [
      // Someone who doesn't work can still have a pension, which debts need to be compared with.
      (f.rules.debt || {}).status === 'needs_data' && x.noIncome && num(x.debt) + x.homeLoan > 0 ? { ...income, value: null, needed: true } : income, ...(x.couple ? [item('partner_income', 'Partner’s income a year', 'income_tax', typeof f.fp.partner_annual_income === 'number' ? f.fp.partner_annual_income : null)] : []),
      housing, ...homeLoan, owed, ...(f.hecs > 0 ? [hecsRepaid] : [item('hecs', 'HECS-HELP', 'income_tax', null, { text: f.fp.has_hecs === false || d.hecsRecorded ? 'None' : null })]),
    ];
    case 'super': return [
      ...(f.age != null && f.age >= formula.RETIREMENT_AGE ? [age, superBalance, ...extraSuper.filter((i) => i.value > 0 || (i.text && i.text !== 'None'))] : [
        age, superBalance, income,
        item('sg', 'Employer super', 'super_savings', null, typeof f.fp.sg_rate === 'number' ? { text: `${f.fp.sg_rate}%` }
          : f.employment === 'self_employed' ? { text: 'None', note: 'Add a rate if you pay yourself super' }
          : { text: `${Math.round(num((f.c.super || {}).sgRate) * 100)}%`, note: 'The legal minimum, until you add yours' }),
        ...extraSuper,
      ]),
    ];
    case 'wealth': return [
      age, cash, superBalance, investments,
      item('property', 'Home and property', propertyAt, !x.homeUnvalued && (x.property > 0 || homeOwner) ? x.property : null, { needed: x.homeUnvalued, text: f.fp.housing && !homeOwner && !(x.property > 0) ? 'None' : null }),
      ...(x.other > 0 ? [item('other', 'Other assets', 'accounts', x.other)] : []),
      ...[...homeLoan, owed, ...(f.hecs > 0 ? [item('hecs', 'HECS-HELP', 'income_tax', f.hecs)] : [])].map((i) => ({ ...i, minus: true })),
    ];
    case 'protection': {
      const i = (f.rules.protection || {}).inputs || {};
      const pts = formula.PROTECTION_POINTS;
      const answer = (k, label, edit, value, points) => item(k, label, edit, null, {
        text: value === true ? 'Yes' : value === false ? 'No' : value === 'not_applicable' ? 'Doesn’t apply' : null,
        note: value === 'not_applicable' ? null : `Worth ${points} of 100 points`, needed: value === null || value === undefined,
      });
      return [
        answer('cover', 'Income protection', 'insurance', i.income, pts.income), answer('life', 'Life or disability cover', 'insurance', i.life, pts.life),
        answer('will', 'Signed will', 'estate', i.will, pts.will), answer('attorney', 'Enduring power of attorney', 'estate', i.attorney, pts.attorney),
        item('other_cover', 'Other cover', 'insurance', null, { text: held(f.fp, { tpd: 'TPD', private_hospital: 'Private hospital', home_contents: 'Home and contents' }) }),
        item('other_documents', 'Other documents', 'estate', null, { text: held(f.fp, { bdbn: 'Super nomination', enduring_guardian: 'Enduring guardian' }) }),
      ];
    }
    default: return [];
  }
}

const HOUSING_TEXT = { rent: 'Renting', mortgage: 'Own, with a mortgage', own_outright: 'Own outright', family: 'With family', other: 'Something else' };
const WORK_TEXT = {
  full_time: 'Full time', part_time: 'Part time', casual: 'Casual', self_employed: 'Self-employed', contractor: 'Contractor',
  unemployed: 'Not working right now', retired: 'Retired', student: 'Student', home_duties: 'Home duties or carer',
};
const RESIDENCY_TEXT = { resident: 'Australian resident', foreign_resident: 'Foreign resident', working_holiday_maker: 'Working holiday maker' };

/** The yes answers by name. 'None' once one is a no, null when nothing is answered. */
function held(fp, labels) {
  const has = Object.keys(labels).filter((k) => fp[k] === true).map((k) => labels[k]);
  return has.join(', ') || (Object.keys(labels).some((k) => fp[k] === false) ? 'None' : null);
}

/**
 * About you: the answers that shape every part and belong to none, in the
 * same shape as a part's inputs. Between them, this list and the parts open
 * every section of answers (test/health-steps.test.js).
 */
function buildAbout(ctx) {
  const f = facts(ctx);
  const item = (key, label, edit, text, needed = false) => ({ key, label, edit, value: null, text, note: null, needed });
  const partner = isObj(f.od.partner) && f.od.partner.name ? String(f.od.partner.name).trim().split(/\s+/)[0] : null;
  const count = Number.isInteger(f.od.dependants) ? f.od.dependants : 0;
  const people = count > 0 ? String(count) : f.fp.has_dependants === false || (f.od.dependants === 0 && f.fp.has_dependants == null) ? 'None' : null;
  return [
    item('age', 'Age', 'dependants', f.age === null ? null : String(f.age), f.age === null),
    item('partner', 'Partner', 'dependants', partner || (f.fp.has_partner === false ? 'None' : null), !partner && f.fp.has_partner !== false),
    item('dependants', 'People who rely on you', 'dependants', people, people === null),
    item('work', 'Work', 'income_tax', WORK_TEXT[f.employment] || null, !WORK_TEXT[f.employment]),
    item('residency', 'Tax residency', 'income_tax', RESIDENCY_TEXT[f.od.tax_residency] || null),
    item('risk', 'Risk profile', 'risk', (ctx.risk && ctx.risk.label) || null),
  ];
}

// The questions (shared/profile-fields.mjs) behind each row.
const ROW_QUESTIONS = {
  cash: ['cash_estimate'], expenses: ['monthly_expenses'], super: ['super_balance'], property: ['home_value'],
  income: ['annual_income'], partner_income: ['partner_annual_income'], housing: ['housing'], home_loan: ['home_loan'],
  owed: ['credit_card', 'bnpl', 'car_loan', 'debt_estimate'], hecs: ['has_hecs', 'hecs_balance'], hecs_repayments: ['has_hecs', 'hecs_balance'],
  cover: ['income_protection'], life: ['life_cover'], will: ['will'], attorney: ['epoa'],
  age: ['date_of_birth'], partner: ['has_partner'], dependants: ['has_dependants', 'count'], work: ['employment_status'],
};
/** Adds `open` to each row: how many of its questions the member still has to answer. `missing` is from readModel. */
function markOpen(rows, missing) {
  const waiting = new Set(Object.values(missing).flat());
  return rows.map((r) => ({ ...r, open: (ROW_QUESTIONS[r.key] || []).filter((q) => waiting.has(q)).length }));
}

/** One plain-English line per part, from the same figures as the score. */
function partSummary(f, key) {
  const r = f.rules[key] || {};
  if (key === 'protection' && r.status !== 'needs_data') return `${r.explanation} These are your own answers.`;
  return r.explanation || '';
}

/** Score parts in display order with lift, summary, checks and the figures behind them. */
function buildParts(ctx) {
  const f = facts(ctx);
  const pillars = (ctx.score && ctx.score.pillars) || [];
  return PART_ORDER.map((key) => {
    const pillar = pillars.find((p) => p.key === key);
    if (!pillar) return null;
    return {
      key, label: PART_LABELS[key], score: pillar.score == null ? null : Math.round(num(pillar.score)), weight: num(pillar.weight),
      lift: partLift(ctx.score, key), summary: partSummary(f, key), checks: partChecks(f, key), inputs: partInputs(f, key),
    };
  }).filter(Boolean);
}

/**
 * Score movement against the earliest recorded day within `days` (default 31),
 * with the part that moved the score most, so members can see why it changed.
 */
/** YYYY-MM-DD. The database driver returns a DATE as a Date at local midnight. */
function isoDay(at) {
  if (!(at instanceof Date)) return String(at).slice(0, 10);
  return [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

function scoreDelta(history, current, today, days = 31, pillars = null) {
  const list = Array.isArray(history) ? history : [];
  const from = new Date(today.getTime() - days * 86400000);
  const base = list.find((h) => new Date(h.at) >= from);
  if (current == null || !base || !Number.isFinite(Number(base.value))) return null;
  const delta = Math.round(num(current) - num(base.value));
  const out = { delta, since: isoDay(base.at) };
  if (!pillars || !isObj(base.parts)) return out;
  const moves = pillars.filter((p) => p.score != null || base.parts[p.key] != null).map((p) => {
    const before = base.parts[p.key];
    const added = before == null && p.score != null;
    const removed = before != null && p.score == null;
    return { key: p.key, label: p.label, added, removed, delta: added || removed ? null : Math.round(num(p.score) - num(before)), weight: num(p.weight) };
  });
  const changedSet = moves.find((m) => m.added || m.removed);
  const biggest = moves.filter((m) => m.delta && Math.sign(m.delta) === Math.sign(delta)).sort((a, b) => Math.abs(b.delta * b.weight) - Math.abs(a.delta * a.weight))[0];
  const why = changedSet || biggest;
  return { ...out, why: why ? { key: why.key, label: why.label, added: why.added, removed: why.removed, delta: why.delta } : null };
}

module.exports = {
  buildSteps, buildParts, buildAbout, markOpen, scoreDelta, partLift, GROWTH_RANGES, PART_LABELS, ALL_KEYS,
  _internal: { eofy, nextJune1, fyLabel, facts },
};
