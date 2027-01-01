'use strict';
// Financial health steps and score parts (lib/health-steps.js) and the step
// service (services/financial-health.js). Deterministic: fixed date, fixed
// constants, stubbed database.
const test = require('node:test');
const assert = require('node:assert/strict');

const { computeMaalScore } = require('../lib/maal-score');
const { getConstants, computeHecsRepayment } = require('../lib/au-constants');
const { buildSteps, buildParts, buildAbout, markOpen, scoreDelta, partLift, _internal } = require('../lib/health-steps');
const { rankActions } = require('../lib/recommendation-actions');
const { createFinancialHealthService, outcomeFor } = require('../services/financial-health');

const TODAY = new Date(2026, 11, 14); // 14 Dec 2026, FY 2026–27

function alex(over = {}) {
  const fp = {
    sg_rate: 12, salary_sacrifice: 0, life_cover: true, income_protection: false, tpd: false, private_hospital: true,
    will: false, epoa: false, credit_card: false, bnpl: false, car_loan: false, ...(over.fp || {}),
  };
  const profile = {
    annual_income: 95000, super_balance: 62000, investment_portfolio: 80082, property_value: 0, hecs_balance: 18200,
    total_debt: 0, cash_savings: 43210, monthly_expenses: 3500, retirement_age: 67, completed_onboarding: true,
    age: 34, onboarding_data: { employment_status: 'full_time', financial_profile: fp }, ...(over.profile || {}),
  };
  const score = computeMaalScore(profile, { today: TODAY });
  return {
    profile, score, today: TODAY, constants: getConstants(TODAY), hecsRepayment: computeHecsRepayment,
    risk: over.risk === undefined ? { profile: 'balanced', label: 'Balanced' } : over.risk,
    investments: over.investments || [{ kind: 'stock', value: 73700 }, { kind: 'etf', value: 6382 }],
    will: over.will || null,
  };
}
const keys = (r) => r.steps.map((s) => s.key);

test('ranking keeps its disclosed formula', () => {
  const ranked = rankActions([
    { key: 'easy-win', impact: 4, urgency: 3, confidence: 5, effort: 1 },
    { key: 'large-project', impact: 5, urgency: 3, confidence: 5, effort: 5 },
    { key: 'uncertain', impact: 5, urgency: 5, confidence: 1, effort: 1 },
  ]);
  assert.deepEqual(ranked.map((a) => a.key), ['easy-win', 'large-project', 'uncertain']);
  assert.equal(ranked[0].rank, 1);
  assert.match(ranked[0].ranking.formula, /impact/);
});

test('someone without their own income sees household wording, and isn’t asked for it twice', () => {
  const home = { annual_income: 0, property_value: 700000, property_mortgage_balance: 500000 };
  const od = (fp) => ({ onboarding_data: { employment_status: 'not_working', partner: { name: 'Sam' }, financial_profile: { partner_annual_income: 80000, ...fp } } });
  const step = buildSteps(alex({ profile: { ...home, ...od({ credit_card: false, bnpl: false, car_loan: false }) } })).steps.find((s) => s.key === 'debt-load');
  assert.match(step.description, /your household’s income/);
  assert.deepEqual(step.rows.find((r) => r.label === 'Household income').value, 80000);
  const ctx = alex({ profile: { annual_income: 0, ...od({}) } });
  const debt = ctx.score.rules.find((r) => r.key === 'debt').explanation;
  assert.match(debt, /what you owe/);
  assert.doesNotMatch(debt, /income/);
});

test('every part lists the figures behind it, and where to change each one', () => {
  const part = (key, profile) => buildParts(alex({ profile })).find((p) => p.key === key);
  const needed = (key, profile) => part(key, profile).inputs.filter((i) => i.needed).map((i) => [i.key, i.edit]);
  assert.deepEqual(needed('super', { super_balance: 0 }), [['super', 'super_savings']]);
  assert.deepEqual(needed('wealth', { super_balance: 0 }), [['super', 'super_savings']]);
  assert.deepEqual(needed('wealth', { age: null }), [['age', 'dependants']]);
  for (const p of buildParts(alex())) assert.ok(p.inputs.length >= 2 && p.inputs.every((i) => i.edit && !i.needed), p.key);
  // The wealth figures add up to the net worth in the sentence above them.
  const wealth = part('wealth', {});
  const total = wealth.inputs.reduce((sum, i) => sum + (i.minus ? -1 : 1) * (i.value || 0), 0);
  assert.ok(wealth.summary.includes(`$${Math.round(total).toLocaleString('en-AU')}`), `${total}: ${wealth.summary}`);
});

test('a home loan without the home’s value leaves wealth out instead of scoring a false loss', () => {
  const answers = (fp) => ({ onboarding_data: { employment_status: 'full_time', financial_profile: { credit_card: false, bnpl: false, car_loan: false, ...fp } } });
  const wealth = (fp) => buildParts(alex({ profile: { property_value: 0, ...answers(fp) } })).find((p) => p.key === 'wealth');
  const open = wealth({ housing: 'mortgage', home_loan: 400000 });
  assert.equal(open.score, null);
  assert.match(open.summary, /what your home is worth/);
  assert.deepEqual(open.inputs.filter((i) => i.needed).map((i) => i.key), ['property']);
  assert.equal(typeof wealth({ housing: 'mortgage', home_loan: 400000, home_value: 700000 }).score, 'number');
  assert.equal(typeof wealth({ housing: 'rent' }).score, 'number');
});

test('each figure opens the place that holds it, and only a real gap is marked', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const no = { credit_card: false, bnpl: false, car_loan: false };
  const input = (part, key, { fp = {}, od = {}, accounts = null, ...profile }) => buildParts(alex({ profile: {
    ...profile, ...(accounts ? { score_detail: accountDetail(accounts) } : {}), onboarding_data: { employment_status: 'full_time', ...od, financial_profile: { ...no, ...fp } },
  } })).find((p) => p.key === part).inputs.find((i) => i.key === key);
  const rental = { accounts: { properties: [{ property_type: 'investment', value: 600000, mortgage_balance: 400000 }] }, property_value: 600000 };
  assert.equal(input('wealth', 'property', { ...rental, fp: { housing: 'rent' } }).edit, 'accounts');
  assert.equal(input('wealth', 'home_loan', { ...rental, fp: { housing: 'rent' } }).edit, 'accounts');
  assert.equal(input('wealth', 'property', { ...rental, fp: { housing: 'mortgage', home_value: 900000, home_loan: 1 } }).edit, 'debt_credit');
  const noBalance = { property_value: 0, fp: { housing: 'mortgage', home_value: 900000 } };
  assert.equal(input('debt', 'home_loan', noBalance).needed, true);
  assert.deepEqual([input('debt', 'owed', noBalance).value, input('debt', 'owed', noBalance).needed], [0, false]);
  assert.equal(input('debt', 'income', { annual_income: 0, od: { employment_status: 'retired' }, fp: { car_loan: true, debt_estimate: 9000 } }).needed, true);
  // A home recorded at $0 with a loan isn't covered by another property's value.
  const mixed = { property_value: 600000, accounts: { properties: [{ property_type: 'ppor', value: 0, mortgage_balance: 300000 }, { property_type: 'investment', value: 600000 }] } };
  assert.equal(input('wealth', 'property', mixed).needed, true);
});

test('every step and check that needs a detail opens it on this page', () => {
  const fresh = alex({ profile: { annual_income: 0, age: null, cash_savings: 0, monthly_expenses: 0, super_balance: 0, onboarding_data: {} } });
  const links = buildSteps(fresh).steps.map((s) => s.link).filter((l) => l && l.to);
  assert.ok(links.filter((l) => l.to === '/app/financial-health').every((l) => l.search && l.search.edit));
  assert.ok(!links.some((l) => l.to.startsWith('/app/settings')), 'nothing sends the member to Settings');
});

test('financial year dates for super and HECS-HELP', () => {
  assert.equal(_internal.fyLabel(TODAY), '2026–27');
  assert.equal(_internal.eofy(TODAY).getMonth(), 5);
  assert.equal(_internal.eofy(TODAY).getFullYear(), 2027);
  assert.equal(_internal.eofy(new Date(2027, 2, 1)).getFullYear(), 2027);
  assert.equal(_internal.nextJune1(new Date(2027, 5, 2)).getFullYear(), 2028);
});

test('super cap step uses the FY cap, the SG rate and salary sacrifice', () => {
  const ctx = alex({ fp: { salary_sacrifice: 2000 } });
  const s = buildSteps(ctx).steps.find((x) => x.key === 'super-cap');
  assert.ok(s, 'super cap step exists');
  // 12% of $95,000 = $11,400; + $2,000 sacrifice = $13,400; cap $32,500 → $19,100 room.
  assert.match(s.description, /\$13,400/);
  assert.match(s.description, /\$32,500/);
  assert.match(s.description, /\$19,100/);
  assert.equal(s.due, '2027-06-30');
  assert.equal(s.part, 'super');
  // This member's super is already on track, so more contributions add no points.
  assert.equal(s.lift, null);
  const behind = alex({ profile: { age: 55, super_balance: 80000 } });
  const lift = buildSteps(behind).steps.find((x) => x.key === 'super-cap').lift;
  assert.ok(lift > 0 && lift <= partLift(behind.score, 'super'));
  assert.equal(s.rows.find((r) => r.label === 'Room left').value, 19100);
});

test('over the cap shows a warning step instead, with no lift claim', () => {
  const ctx = alex({ profile: { annual_income: 250000 }, fp: { salary_sacrifice: 5000 } });
  const r = buildSteps(ctx);
  assert.ok(!keys(r).includes('super-cap'));
  const over = r.steps.find((x) => x.key === 'super-over-cap');
  assert.ok(over);
  assert.equal(over.lift, null);
});

test('HECS-HELP step estimates the compulsory repayment from the constants', () => {
  const ctx = alex();
  const s = buildSteps(ctx).steps.find((x) => x.key === 'hecs-plan');
  const expected = computeHecsRepayment(95000 - 1000, 18200, TODAY).annualRepayment;
  assert.equal(s.rows.find((r) => r.label === 'Estimated yearly repayment').value, expected);
  assert.equal(s.due, '2027-06-01');
  assert.ok(!keys(buildSteps(alex({ profile: { hecs_balance: 0 } }))).includes('hecs-plan'));
});

test('investments step compares growth assets with the chosen risk profile', () => {
  const s = buildSteps(alex()).steps.find((x) => x.key === 'investments-risk');
  assert.match(s.description, /^100% of your \$80,082 portfolio/);
  assert.match(s.description, /balanced/);
  assert.equal(s.lift, null);
  assert.ok(!keys(buildSteps(alex({ risk: { profile: 'high-growth', label: 'High Growth' } }))).includes('investments-risk'));
  assert.ok(keys(buildSteps(alex({ risk: null }))).includes('data-risk'));
  assert.ok(!keys(buildSteps(alex({ investments: [] }))).some((k) => k.startsWith('investments') || k === 'data-risk'));
});

test('the parts and About you open every section of answers, and hold every open question', () => {
  const { readModel, SECTIONS } = require('../lib/financial-profile');
  const ctx = alex({ profile: { onboarding_data: {} } });
  const lists = { ...Object.fromEntries(buildParts(ctx).map((p) => [p.key, p.inputs])), about: buildAbout(ctx) };
  const opened = new Set(Object.values(lists).flat().map((i) => i.edit));
  assert.deepEqual(SECTIONS.filter((s) => !opened.has(s)), []);

  // Every open question shows as open on a row, so 'N left' always leads to it.
  for (const od of [{}, { employment_status: 'full_time', partner: { name: 'Sam' }, financial_profile: { housing: 'mortgage', has_hecs: true, credit_card: true } }, { financial_profile: { housing: 'own_outright', has_dependants: true, no_income: true } }]) {
    const c = alex({ profile: { age: null, annual_income: 0, super_balance: 0, cash_savings: 0, monthly_expenses: 0, hecs_balance: 0, property_value: 0, total_debt: 0, investment_portfolio: 0, score_detail: {}, score_inputs: {}, onboarding_data: od }, risk: null });
    const { missing } = readModel(c.profile, { effective: c.profile });
    const rows = [...buildParts(c).flatMap((x) => x.inputs), ...buildAbout(c)];
    for (const s of SECTIONS.filter((x) => x !== 'risk')) for (const q of missing[s]) {
      assert.ok(markOpen(rows, { only: [q] }).some((r) => r.open === 1 && (r.edit === s)), `${q} ${JSON.stringify(od)}`);
    }
    assert.equal(markOpen(rows, {}).some((r) => r.open), false);
  }
});

test('a paid-off HECS-HELP account shows None, and super extras stay visible after 67', () => {
  const inputs = (key, profile) => Object.fromEntries(buildParts(alex({ profile })).find((p) => p.key === key).inputs.map((i) => [i.key, i.text]));
  assert.equal(inputs('debt', { hecs_balance: 0, score_detail: { hecsRecorded: true, hecs: 0 } }).hecs, 'None');
  assert.equal(inputs('super', { age: 70, onboarding_data: { date_of_birth: '1955-01-01', financial_profile: { smsf: true } } }).other_super, 'Self-managed fund');
});

test('About you shows what was answered, and marks what the score still needs', () => {
  const text = (od) => Object.fromEntries(buildAbout(alex({ profile: { age: null, onboarding_data: od }, risk: null })).map((i) => [i.key, i.text ?? (i.needed ? 'needed' : 'optional')]));
  assert.deepEqual(text({}), { age: 'needed', partner: 'needed', dependants: 'needed', work: 'needed', residency: 'optional', risk: 'optional' });
  const full = text({ employment_status: 'part_time', tax_residency: 'resident', dependants: 2, partner: { name: 'Sam Morgan' }, financial_profile: { has_dependants: true } });
  assert.deepEqual([full.partner, full.dependants, full.work, full.residency], ['Sam', '2', 'Part time', 'Australian resident']);
  const single = text({ dependants: 0, financial_profile: { has_partner: false, has_dependants: false } });
  assert.deepEqual([single.partner, single.dependants], ['None', 'None']);
});

test('protection and estate steps follow the Financial profile answers', () => {
  let r = buildSteps(alex());
  assert.ok(keys(r).includes('income-protection'));
  assert.ok(keys(r).includes('estate-will'));
  assert.ok(keys(r).includes('estate-epoa'));
  // A will only counts once it's signed.
  assert.ok(keys(buildSteps(alex({ will: { status: 'created' } }))).includes('estate-will'));
  r = buildSteps(alex({ fp: { income_protection: true, epoa: true }, will: { status: 'signed' } }));
  assert.ok(!keys(r).includes('income-protection'));
  assert.ok(!keys(r).includes('estate-will'));
  assert.ok(r.resolved.includes('step:income-protection'));
  assert.ok(r.resolved.includes('step:estate-will'));
  assert.ok(r.resolved.includes('step:estate-epoa'));
  const fresh = alex({ fp: { life_cover: undefined, income_protection: undefined, tpd: undefined, private_hospital: undefined } });
  assert.ok(keys(buildSteps(fresh)).includes('data-insurance'));
});

test('missing data becomes data steps, and missing data never resolves a step', () => {
  const ctx = alex({ profile: { annual_income: 0, age: undefined, cash_savings: 0 } });
  const r = buildSteps(ctx);
  assert.ok(keys(r).includes('data-income'));
  assert.ok(keys(r).includes('data-age'));
  assert.ok(keys(r).includes('data-cash'));
  assert.ok(!r.resolved.includes('step:debt-load'));
  assert.ok(!r.resolved.includes('step:super-projection'));
});

test('steps are ranked, and each lift is what reaching its target alone would add', () => {
  const ctx = alex();
  const r = buildSteps(ctx);
  for (let i = 1; i < r.steps.length; i++) assert.ok(r.steps[i - 1].rank_score >= r.steps[i].rank_score);
  for (const p of ctx.score.pillars) {
    // Rounding the whole score can differ by a point from rounding the part.
    assert.ok(Math.abs((partLift(ctx.score, p.key) || 0) - (100 - p.score) * p.share) <= 1, p.key);
  }
  for (const s of r.steps) assert.ok(s.source_key.startsWith('step:'));
  // Taking up income protection really does move the score by the points shown.
  const step = r.steps.find((s) => s.key === 'income-protection');
  assert.equal(step.lift, alex({ fp: { income_protection: true } }).score.score - ctx.score.score);
  // A HECS-HELP plan is useful but changes nothing the score measures.
  assert.equal(r.steps.find((s) => s.key === 'hecs-plan').lift, null);
});

test('debt steps promise only what reaching their target adds', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const withDebts = (debts) => {
    const detail = accountDetail({ debts, cashAccounts: [{ balance: 43210 }], superAccounts: [{ balance: 62000 }] });
    return alex({ profile: { total_debt: debts.reduce((a, d) => a + d.balance, 0), score_detail: detail } });
  };
  const liftOf = (ctx, key) => buildSteps(ctx).steps.find((s) => s.key === key).lift;
  // $32,000 on the car and $3,671 of HECS-HELP are 37.7% of $95,000. The target
  // is 30% ($28,500), and HECS-HELP stays, so the car has to come down to $24,679.
  const car = withDebts([{ kind: 'car', balance: 32000, min_payment: 32000 / 12 }]);
  const paid = withDebts([{ kind: 'car', balance: 24679, min_payment: 24679 / 12 }]);
  assert.equal(liftOf(car, 'debt-load') || 0, paid.score.score - car.score.score);
  // A card of $12,000 against $3,500 of monthly spending: $8,500 looks carried.
  const card = withDebts([{ kind: 'credit_card', balance: 12000 }]);
  assert.equal(liftOf(card, 'card-balance'), withDebts([{ kind: 'credit_card', balance: 3500 }]).score.score - card.score.score);
});

test('the HECS-HELP repayment shows whether or not the debt part can be measured', () => {
  const row = (over) => buildParts(alex(over)).find((p) => p.key === 'debt').inputs.find((i) => i.key === 'hecs_repayments');
  const unanswered = { onboarding_data: { employment_status: 'full_time' }, hecs_balance: 200000 };
  assert.equal(buildParts(alex({ profile: { ...unanswered, annual_income: 120000 } })).find((p) => p.key === 'debt').score, null);
  assert.equal(row({ profile: { ...unanswered, annual_income: 120000 } }).value, 7421);
  assert.equal(row({ profile: { ...unanswered, annual_income: 60000 } }).text, 'None');
  // No income given: unknown, not "None".
  assert.equal(row({ profile: { ...unanswered, annual_income: 0 } }).text, null);
});

test('no points are promised while the two-week limit holds the score', () => {
  const ctx = alex({ profile: { cash_savings: 1000, investment_portfolio: 0, age: 60, super_balance: 560000, annual_income: 60000 }, fp: { income_protection: true, will: true, epoa: true } });
  assert.equal(ctx.score.capped, true);
  assert.equal(partLift(ctx.score, 'super'), null);
  assert.ok(partLift(ctx.score, 'savings') > 0);
});

test('super cap steps close once the cap is used, not passed, or no longer matters', () => {
  const of = (sacrifice, profile = {}) => buildSteps(alex({ fp: { salary_sacrifice: sacrifice }, profile }));
  const cap = getConstants(TODAY).super.concessionalCap;
  const room = cap - 11400; // 12% of $95,000 comes from the employer
  const state = (r, key) => (keys(r).includes(key) ? 'open' : r.resolved.includes(`step:${key}`) ? 'done' : r.cleared.includes(`step:${key}`) ? 'cleared' : 'left');
  assert.deepEqual([state(of(0), 'super-cap'), state(of(0), 'super-over-cap')], ['open', 'done']);
  assert.deepEqual([state(of(room - 500), 'super-cap'), state(of(room - 500), 'super-over-cap')], ['done', 'done']);
  assert.deepEqual([state(of(room + 5000), 'super-cap'), state(of(room + 5000), 'super-over-cap')], ['cleared', 'open']);
  assert.deepEqual([state(of(0, { age: 76 }), 'super-cap'), state(of(0, { age: 76 }), 'super-over-cap')], ['cleared', 'cleared']);
  // An income that has gone missing says nothing either way.
  assert.equal(state(of(0, { annual_income: 0 }), 'super-cap'), 'left');
});

test('the HECS-HELP step is done when the account reaches $0, and only cleared when it is hidden', () => {
  const { accountDetail } = require('../lib/score-inputs');
  const of = (account) => buildSteps(alex({ profile: { hecs_balance: 0, score_detail: accountDetail({ debts: [{ kind: 'hecs', ...account }] }) } }));
  assert.ok(of({ balance: 0 }).resolved.includes('step:hecs-plan'));
  const hidden = of({ balance: 18200, include_in_net_worth: false });
  assert.ok(hidden.cleared.includes('step:hecs-plan') && !hidden.resolved.includes('step:hecs-plan'));
  // The account was deleted and nothing is typed.
  assert.ok(buildSteps(alex({ profile: { hecs_balance: 0 } })).cleared.includes('step:hecs-plan'));
});

test('steps that stop applying are cleared, not left open or marked done', () => {
  const retired = alex({ profile: { annual_income: 0, age: 61, onboarding_data: { employment_status: 'retired', financial_profile: { credit_card: false, bnpl: false, car_loan: false } } } });
  const r = buildSteps(retired);
  for (const key of ['step:income-protection', 'step:life-cover', 'step:data-insurance', 'step:data-income']) {
    assert.ok(r.cleared.includes(key), key);
    assert.ok(!r.resolved.includes(key) && !keys(r).includes(key.slice(5)), key);
  }
});

test('parts carry their answers and how they measure up', () => {
  const parts = buildParts(alex());
  assert.deepEqual(parts.map((p) => p.key), ['savings', 'debt', 'super', 'wealth', 'protection']);
  const answer = (key) => parts.find((p) => p.key === 'protection').inputs.find((i) => i.key === key).text;
  assert.deepEqual(['life', 'cover', 'will'].map(answer), ['Yes', 'No', 'No']);
  assert.ok(parts.find((p) => p.key === 'savings').checks.some((c) => c.key === 'buffer'));
  const missing = buildParts(alex({ profile: { monthly_expenses: 0 } })).find((p) => p.key === 'savings');
  assert.equal(missing.score, null);
  assert.equal(missing.lift, null);
  assert.deepEqual(missing.checks, []);
  assert.deepEqual(missing.inputs.filter((i) => i.needed).map((i) => i.key), ['expenses']);
});

test('score change compares with the earliest point in the last month', () => {
  const history = [{ value: 60, at: '2026-10-01' }, { value: 64, at: '2026-11-20' }, { value: 70, at: '2026-12-10' }];
  assert.deepEqual(scoreDelta(history, 72, TODAY), { delta: 8, since: '2026-11-20' });
  assert.equal(scoreDelta([{ value: 64, at: new Date(2026, 10, 20) }], 72, TODAY).since, '2026-11-20');
  assert.equal(scoreDelta([], 72, TODAY), null);
  assert.equal(scoreDelta(history, null, TODAY), null);
  // With the parts stored, it also says which part moved the score most.
  const pillars = [{ key: 'savings', label: 'Liquidity', score: 80, share: 0.6 }, { key: 'debt', label: 'Debt-to-income', score: 60, share: 0.4 }];
  const why = (parts) => scoreDelta([{ value: 64, at: '2026-11-20', parts }], 72, TODAY, 31, pillars).why;
  assert.deepEqual(why({ savings: 60, debt: 62 }), { key: 'savings', label: 'Liquidity', added: false, removed: false, delta: 20 });
  assert.equal(why({ savings: null, debt: 60 }).added, true);
});

test('Financial profile answers count in the Protection part only once they are all given', () => {
  const protection = (fp, profile) => alex({ fp, profile }).score.pillars.find((p) => p.key === 'protection').score;
  assert.equal(protection({ income_protection: undefined, will: undefined }), null);
  // Income 45 and life 25 of 100.
  assert.equal(protection({ income_protection: true }), 70);
  assert.equal(protection({ income_protection: true, will: true, epoa: true }), 100);
  // Private health and set-up are no longer part of it.
  assert.equal(protection({ private_hospital: false }, { completed_onboarding: false }), protection({}));
});

// ─── Service ───────────────────────────────────────────────────────────────

function stubDb(rows) {
  const calls = [];
  return {
    calls,
    listRecommendations: async () => rows,
    syncSteps: async (...a) => { calls.push(['sync', ...a]); },
    getRecommendation: async (_u, id) => rows.find((r) => String(r.id) === String(id)) || null,
    recordTransition: async (u, id, event, outcome) => { calls.push(['transition', event, outcome]); return { ...rows.find((r) => String(r.id) === String(id)), status: event.to_status, dismiss_reason: event.reason }; },
    setContext: async (u, id, text) => { calls.push(['context', text]); const r = rows.find((x) => String(x.id) === String(id)); return r ? { ...r, user_context: text } : null; },
  };
}

test('service syncs steps, closes resolved ones with outcomes and shapes the page', async () => {
  const ctx = alex({ fp: { epoa: true } });
  const rows = [{ id: 3, source_key: 'step:estate-epoa', status: 'pending', title: 'x', detail: {} }];
  const db = stubDb(rows);
  const svc = createFinancialHealthService({ db, context: async () => ({ ...ctx, row: ctx.profile }), history: async () => [], now: () => TODAY });
  const page = await svc.overview(42);
  const sync = db.calls.find((c) => c[0] === 'sync');
  assert.equal(sync[1], 42);
  assert.ok(sync[3].includes('step:estate-epoa'));
  assert.equal(page.parts.length, 5);
  assert.equal(page.profile.total, 7);
  assert.equal(page.details.total, 7); // the profile the page edits, from the same read
  assert.equal(page.steps[0].id, '3');
});

test('marking done needs no measurable outcome, but records one when it can', async () => {
  const ctx = alex();
  const rows = [
    { id: 1, status: 'in_progress', source_key: 'step:estate-will', detail: {} },
    { id: 2, status: 'pending', source_key: 'step:debt-load', detail: { metric: 'debt' }, baseline: { value: 50, unit: 'percent' }, target: { operator: '<=', value: 30 } },
  ];
  const db = stubDb(rows);
  const svc = createFinancialHealthService({ db, context: async () => ctx, now: () => TODAY });
  await svc.transition(42, '1', 'completed');
  assert.equal(db.calls[0][2], null);
  await svc.transition(42, '2', 'completed');
  const o = db.calls[1][2];
  assert.equal(o.metric, 'debt');
  assert.equal(o.target_met, true);
  assert.ok(o.delta > 0);
  await assert.rejects(() => svc.transition(42, '99', 'completed'), /not found/);
});

test('dismiss reasons, undo and context limits', async () => {
  const rows = [{ id: 5, status: 'pending', source_key: 'step:estate-will', detail: {} }, { id: 6, status: 'completed', source_key: 'step:x', detail: {} }];
  const db = stubDb(rows);
  const svc = createFinancialHealthService({ db, context: async () => alex(), now: () => TODAY });
  const d = await svc.transition(42, '5', 'dismissed', 'not_applicable');
  assert.equal(d.dismiss_reason, 'not_applicable');
  await svc.transition(42, '5', 'dismissed', 'anything');
  assert.equal(db.calls[1][1].reason, 'dismissed');
  await svc.transition(42, '6', 'pending');
  await assert.rejects(() => svc.transition(42, '6', 'in_progress'), /isn’t possible/);
  await assert.rejects(() => svc.setContext(42, '5', 'x'.repeat(501)), /500/);
  const c = await svc.setContext(42, '5', '  We rent and plan to buy in 2 years. ');
  assert.equal(c.user_context, 'We rent and plan to buy in 2 years.');
});

test('outcomeFor flips the delta for "at most" targets', () => {
  const o = outcomeFor({ detail: { metric: 'debt' }, baseline: { value: 50 }, target: { operator: '<=', value: 35 } },
    [{ key: 'debt', observed: { value: 30, unit: 'percent' }, target: { operator: '<=', value: 35 } }], TODAY);
  assert.equal(o.delta, 20);
  assert.equal(o.outcome_status, 'target_met');
});
