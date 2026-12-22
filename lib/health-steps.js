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
 * come down first; a home loan's repayments only make up the rest.
 */
function atDebtTarget(x, parts) {
  const { load, repayments, homeRepayments, household } = parts.debt;
  const other = repayments - homeRepayments;
  const limit = 0.3 * household;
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
    out.push(step({
      key: 'debt-load', part: 'debt', category: 'debt', lift,
      title: 'Bring your debt repayments down',
      description: pct > 30
        ? `Your repayments take about ${pct}% of your ${shared ? 'household’s ' : ''}income. Above 30% is a common warning line.`
        : `Your debts, not counting a home loan or HECS-HELP, come to about ${num(r.other_debt_percent)}% of a year’s income. Under 30% is more comfortable.`,
      about: 'A home loan counts through its repayments, not its size. HECS-HELP is left out here because repayments depend on your income.',
      rows: [
        { label: 'Other debts', value: num(debt), money: true },
        ...(homeLoan > 0 ? [{ label: 'Home loan', value: homeLoan, money: true }] : []),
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
      source: 'From your accounts and Financial profile',
    }));
  }
  if (f.hecs > 0 && f.income > 0 && typeof ctx.hecsRepayment === 'function') {
    const rep = ctx.hecsRepayment(f.income, f.hecs, f.today) || {};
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
  if (f.income > 0 && cap > 0 && (f.age == null || f.age < 75)) {
    const sgPct = f.x.sgRate == null ? num(s.sgRate) * 100 : f.x.sgRate * 100;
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
      const lift = f.points({ salarySacrifice: sacrifice + room });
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
      source: 'From your accounts and Financial profile',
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
      description: 'Tell HelloMaal whether you hold income protection and life or disability cover, so Risk protection can be part of your score.',
      about: 'Until you answer, this part is left out of your score. It doesn’t count against you.',
      considerations: [
        { title: 'Cover through super', body: 'Many super funds include life, TPD and income protection cover. Your fund’s statement lists it.' },
      ],
      link: { label: 'Add insurance details', to: '/app/settings/financial-profile', search: { section: 'insurance' } },
      impact: 3, urgency: 3, confidence: 5, effort: 1,
      source: 'From your Financial profile',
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
      link: { label: 'Update insurance details', to: '/app/settings/financial-profile', search: { section: 'insurance' } },
      impact: impactFromLift(lift, 4), urgency: 3, confidence: 4, effort: 2,
      source: 'From your Financial profile',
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
        : 'You haven’t recorded a signed will in HelloMaal yet. If you have one, mark it in your Financial profile.',
      considerations: [
        { title: 'Prepare one in HelloMaal', body: 'Estate planning (Beta) walks you through a will you print, sign and have witnessed.' },
        { title: 'Super is separate', body: 'Super doesn’t automatically follow your will. A binding death benefit nomination tells your fund who to pay.' },
      ],
      link: unanswered ? { label: 'Answer in Financial profile', to: '/app/settings/financial-profile', search: { section: 'estate' } }
        : { label: 'Open Estate planning', to: '/app/services/estate-planning' },
      impact: impactFromLift(lift, 3), urgency: toSign ? 4 : 2, confidence: 4, effort: 3,
      source: 'From your Financial profile',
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
        { title: 'Already have one?', body: 'Mark it in the Estate section of your Financial profile.' },
      ],
      link: { label: 'Update estate details', to: '/app/settings/financial-profile', search: { section: 'estate' } },
      impact: impactFromLift(lift, 3), urgency: 2, confidence: 4, effort: 3,
      source: 'From your Financial profile',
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
      link: { label: 'Add income', to: '/app/settings/financial-profile', search: { section: 'income_tax' } },
      impact: 4, urgency: 3, confidence: 5, effort: 1, source: 'From your Financial profile',
    }));
  }
  if (f.age == null) {
    out.push(step({
      key: 'data-age', category: 'profile',
      title: 'Add your date of birth',
      description: 'Your age sets your super and net worth benchmarks. Without it, those parts are left out of your score.',
      link: { label: 'Add date of birth', to: '/app/settings/profile' },
      impact: 3, urgency: 3, confidence: 5, effort: 1, source: 'From your profile',
    }));
  }
  if (f.x.debt === null) {
    out.push(step({
      key: 'data-debt', ask: f.x.debtMissing ? 'loan' : 'owed', category: 'profile',
      title: f.x.debtMissing ? 'Add the loan you told us about' : 'Tell us what you owe',
      description: f.x.debtMissing ? 'You said you have a loan, but there’s no balance for it yet. Add it so your score is right.'
        : 'Add your debts, or tell us you have none. HelloMaal doesn’t guess, so there’s no score until we know.',
      link: f.x.debtMissing ? { label: 'Add an account', action: 'add-account' }
        : { label: 'Answer in Financial profile', to: '/app/settings/financial-profile', search: { section: 'debt_credit' } },
      impact: 5, urgency: 4, confidence: 5, effort: 1, source: 'From your Financial profile',
    }));
  }
  if (f.x.cash === null || !(f.x.expenses > 0)) {
    out.push(step({
      key: 'data-cash', ask: f.x.cash === null ? 'accounts' : 'expenses', category: 'profile',
      title: f.x.cash === null ? 'Add your bank accounts' : 'Add your monthly expenses',
      description: 'Your cash and monthly spending show how many months of expenses you could cover. It’s the biggest part of your score.',
      link: f.x.cash === null ? { label: 'Add an account', action: 'add-account' } : { label: 'Add my expenses', to: '/app/financial-health', search: { part: 'savings' } },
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
  const cleared = ALL_KEYS.filter((k) => !active.has(`step:${k}`) && !resolved.includes(`step:${k}`) && noLongerApplies(k, f)).map((k) => `step:${k}`);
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
    case 'hecs-plan': return f.hecs <= 0 && f.fp.has_hecs === false;
    case 'super-projection': return !!r.super && r.super.status === 'healthy';
    case 'wealth-trajectory': return !!r.wealth && r.wealth.status === 'healthy';
    case 'data-insurance': return typeof f.x.incomeProtection === 'boolean' && typeof f.x.lifeCover === 'boolean';
    case 'income-protection': return f.x.incomeProtection === true;
    case 'data-risk': return !!(ctx.risk && ctx.risk.profile);
    case 'estate-will': return willDone(f, ctx);
    case 'estate-epoa': return f.x.attorney === true;
    case 'data-income': return f.income > 0;
    case 'data-age': return f.age != null;
    case 'data-cash': return f.x.cash !== null && f.x.expenses > 0;
    default: return false; // super cap steps reset each year; investments mix may drift back
  }
}

function noLongerApplies(key, f) {
  switch (key) {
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

/** Where the missing details for the super and wealth parts are added. */
function detailsAt(x) {
  if (x.age === null) return 'profile';
  if (x.superBalance === null) return 'super_savings';
  return x.debt === null ? 'debt_credit' : 'income_tax';
}

const EXPENSES_FROM = { transactions: 'From your last three months of transactions.', budget: 'From your monthly budget.', stated: 'As you told us.' };

/** One protection answer as a check, saying it is the member's own answer. */
function answerCheck(key, points, value, { yes, no, ask }) {
  if (value === 'not_applicable') return check(key, yes, 'not_applicable', no);
  if (value === true) return check(key, yes, 'on_track', `You told us this is in place. Worth ${points} of 100 points here.`);
  if (value === false) return check(key, yes, 'attention', `Not in place yet. Worth ${points} of 100 points here.`);
  return check(key, `${yes}: not answered`, 'to_complete', ask);
}

function partChecks(f, key) {
  const r = f.rules[key] || {};
  const status = r.status;
  const met = status === 'healthy' ? 'on_track' : status === 'attention' ? 'attention' : 'to_complete';
  const x = f.x;
  switch (key) {
    case 'savings': return [
      x.cash !== null ? check('cash', 'Cash savings added', 'on_track', `${aud(f.cash)} across your cash accounts.`)
        : check('cash', 'Cash savings needed', 'to_complete', 'Add your bank accounts, even one with $0. We don’t guess.'),
      f.expenses > 0 ? check('expenses', 'Monthly expenses added', 'on_track', `About ${aud(f.expenses)} a month. ${EXPENSES_FROM[x.expensesSource] || ''}`.trim())
        : check('expenses', 'Monthly expenses needed', 'to_complete', 'Add roughly what you spend in a month, including rent or home loan repayments.'),
      check('buffer', 'Six months of expenses covered', met, r.explanation || ''),
      ...(x.spendShare == null ? [] : [check('spending', 'Spending 80% or less of what comes in', x.spendShare <= 0.8 ? 'on_track' : 'attention',
        `About ${Math.round(x.spendShare * 100)}% over the last three months, from your transactions.`)]),
    ];
    case 'debt': return [
      f.income > 0 || x.noIncome ? check('income', 'Income added', 'on_track', f.income > 0 ? `${aud(f.income)} a year before tax.` : 'You told us you’re not working.')
        : check('income', 'Income needed', 'to_complete', 'Add your income in Financial profile to compare it with your repayments.'),
      ...(x.debt === null ? [check('owed', x.debtMissing ? 'Loan balance needed' : 'What you owe', 'to_complete',
        x.debtMissing ? 'You said you have a loan. Add its balance in Accounts.' : 'Add your debts, or answer No to each question in Debt and credit if you have none.')] : []),
      check('repayments', 'Repayments under 30% of income', status === 'needs_data' ? 'to_complete' : num(r.observed && r.observed.value) <= 30 ? 'on_track' : 'attention', r.explanation || ''),
      ...(x.cardCarried >= 200 ? [check('cards', 'Card balance paid off each month', 'attention', `About ${aud(x.cardCarried)} looks carried over. Carried card debt counts 1.6 times other debt.`)] : []),
      f.hecs > 0 ? check('hecs', 'HECS-HELP', 'not_applicable', 'Not counted here, because repayments depend on your income. It is taken off your net worth.')
        : check('hecs', 'HECS-HELP', 'not_applicable', 'You have no HECS-HELP balance recorded.'),
    ];
    case 'super': return [
      status !== 'needs_data' ? check('inputs', 'Super details added', 'on_track', 'Your balance, age and income are used here.')
        : { ...check('inputs', 'Super details needed', 'to_complete', r.explanation || ''), add_at: detailsAt({ ...x, debt: 0 }) },
      ...(f.age != null && f.age >= formula.RETIREMENT_AGE ? [] : [
        typeof f.fp.sg_rate === 'number' ? check('sg', 'Employer contribution rate added', 'on_track', `${f.fp.sg_rate}% of your salary.`)
          : f.employment === 'self_employed' ? check('sg', 'Employer contribution rate', 'to_complete', 'You’re self-employed, so we count no employer super. Add a rate if you pay yourself super.')
          : check('sg', 'Employer contribution rate needed', 'to_complete', `Add your employer’s super rate in Financial profile. We assume ${Math.round(num((f.c.super || {}).sgRate) * 100)}% until you do.`)]),
      check('projection', 'On track for a comfortable retirement', met, r.explanation || ''),
    ];
    case 'wealth': return [
      status !== 'needs_data' ? check('inputs', 'Details added', 'on_track', 'Used to compare you with Australians your age.')
        : { ...check('inputs', 'Details needed', 'to_complete', r.explanation || ''), add_at: detailsAt(x) },
      check('benchmark', 'Net worth at or above the middle for your age', met, r.explanation || ''),
      ...(x.netWorthGrowth == null ? [] : [check('growth', 'Net worth grew over the last year', x.netWorthGrowth > 0 ? 'on_track' : 'attention',
        `It changed by ${x.netWorthGrowth < 0 ? '−' : ''}${aud(Math.abs(x.netWorthGrowth))} in 12 months, across the same accounts.`)]),
    ];
    case 'protection': {
      const i = r.inputs || {};
      const pts = formula.PROTECTION_POINTS;
      return [
        answerCheck('cover', pts.income, i.income, { yes: 'Income protection', no: 'Only counts while you’re working.', ask: 'Tell us whether you hold income protection. Many people have it through super.' }),
        answerCheck('life', pts.life, i.life, { yes: 'Life or disability cover', no: 'Only counts when someone relies on you or you have a home loan.', ask: 'Tell us whether you hold life or TPD cover. Many people have it through super.' }),
        answerCheck('will', pts.will, i.will, { yes: 'A signed will', no: '', ask: 'Tell us whether you have a will.' }),
        answerCheck('attorney', pts.attorney, i.attorney, { yes: 'Enduring power of attorney', no: '', ask: 'Tell us whether you have an enduring power of attorney.' }),
      ];
    }
    default: return [];
  }
}

/** One plain-English line per part, from the same figures as the score. */
function partSummary(f, key) {
  const r = f.rules[key] || {};
  if (key === 'protection' && r.status !== 'needs_data') return `${r.explanation} These are your own answers.`;
  return r.status === 'needs_data' ? `This part isn’t in your score yet. ${r.explanation || ''}`.trim() : r.explanation || '';
}

/** Score parts in display order with lift, summary and checks. */
function buildParts(ctx) {
  const f = facts(ctx);
  const pillars = (ctx.score && ctx.score.pillars) || [];
  return PART_ORDER.map((key) => {
    const pillar = pillars.find((p) => p.key === key);
    if (!pillar) return null;
    return {
      key, label: PART_LABELS[key], score: pillar.score == null ? null : Math.round(num(pillar.score)), weight: num(pillar.weight),
      lift: partLift(ctx.score, key), summary: partSummary(f, key), checks: partChecks(f, key),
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
  buildSteps, buildParts, scoreDelta, partLift, GROWTH_RANGES, PART_LABELS, ALL_KEYS,
  _internal: { eofy, nextJune1, fyLabel, facts },
};
