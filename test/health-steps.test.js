'use strict';
// Financial health steps and score parts (lib/health-steps.js) and the step
// service (services/financial-health.js). Deterministic: fixed date, fixed
// constants, stubbed database.
const test = require('node:test');
const assert = require('node:assert/strict');

const { computeMaalScore } = require('../lib/maal-score');
const { getConstants, computeHecsRepayment } = require('../lib/au-constants');
const { buildSteps, buildParts, scoreDelta, partLift, _internal } = require('../lib/health-steps');
const { rankActions } = require('../lib/recommendation-actions');
const { createFinancialHealthService, outcomeFor } = require('../services/financial-health');

const TODAY = new Date(2026, 11, 14); // 14 Dec 2026, FY 2026–27

function alex(over = {}) {
  const fp = {
    sg_rate: 12, salary_sacrifice: 0, life_cover: true, income_protection: false, tpd: false, private_hospital: true,
    will: false, epoa: false, ...(over.fp || {}),
  };
  const profile = {
    annual_income: 95000, super_balance: 62000, investment_portfolio: 80082, property_value: 0, hecs_balance: 18200,
    total_debt: 0, cash_savings: 43210, monthly_expenses: 3500, retirement_age: 67, completed_onboarding: true,
    age: 34, onboarding_data: { employment_status: 'full_time', financial_profile: fp }, ...(over.profile || {}),
  };
  const score = computeMaalScore(profile);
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
  assert.equal(s.lift, partLift(ctx.score, 'super'));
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
  const expected = computeHecsRepayment(95000, 18200, TODAY).annualRepayment;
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

test('protection and estate steps follow the Financial profile answers', () => {
  let r = buildSteps(alex());
  assert.ok(keys(r).includes('income-protection'));
  assert.ok(keys(r).includes('estate-will'));
  assert.ok(keys(r).includes('estate-epoa'));
  r = buildSteps(alex({ fp: { income_protection: true, epoa: true }, will: { status: 'created' } }));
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

test('steps are ranked and every lift is the part headroom times its weight', () => {
  const ctx = alex();
  const r = buildSteps(ctx);
  for (let i = 1; i < r.steps.length; i++) assert.ok(r.steps[i - 1].rank_score >= r.steps[i].rank_score);
  for (const p of ctx.score.pillars) {
    assert.equal(partLift(ctx.score, p.key), Math.round((100 - p.score) * p.weight) || null);
  }
  for (const s of r.steps) assert.ok(s.source_key.startsWith('step:'));
});

test('parts carry checks for every score part', () => {
  const parts = buildParts(alex());
  assert.deepEqual(parts.map((p) => p.key), ['savings', 'debt', 'super', 'wealth', 'protection']);
  const protection = parts.find((p) => p.key === 'protection');
  assert.equal(protection.checks.find((c) => c.key === 'health').state, 'on_track');
  assert.equal(protection.checks.find((c) => c.key === 'cover').state, 'attention');
  const debt = buildParts(alex({ profile: { hecs_balance: 0 } })).find((p) => p.key === 'debt');
  assert.equal(debt.checks.find((c) => c.key === 'hecs').state, 'not_applicable');
});

test('score change compares with the earliest point in the last month', () => {
  const history = [{ value: 60, at: '2026-10-01' }, { value: 64, at: '2026-11-20' }, { value: 70, at: '2026-12-10' }];
  assert.deepEqual(scoreDelta(history, 72, TODAY), { delta: 8, since: '2026-11-20' });
  assert.equal(scoreDelta([], 72, TODAY), null);
});

test('financial profile insurance answers now count in the Protection part', () => {
  const base = { annual_income: 90000, completed_onboarding: true, retirement_age: 67 };
  const none = computeMaalScore(base).pillars.find((p) => p.key === 'protection').score;
  const told = computeMaalScore({ ...base, onboarding_data: { financial_profile: { income_protection: true, life_cover: true, private_hospital: true } } })
    .pillars.find((p) => p.key === 'protection').score;
  assert.equal(none, 30);
  assert.equal(told, 100);
  const partial = computeMaalScore({ ...base, onboarding_data: { financial_profile: { life_cover: true } } }).pillars.find((p) => p.key === 'protection').score;
  assert.equal(partial, 55);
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
  assert.equal(page.smart_score.status, 'coming_soon');
  assert.equal(page.parts.length, 5);
  assert.equal(page.profile.total, 7);
  assert.equal(page.steps[0].id, '3');
});

test('marking done needs no measurable outcome, but records one when it can', async () => {
  const ctx = alex();
  const rows = [
    { id: 1, status: 'in_progress', source_key: 'step:estate-will', detail: {} },
    { id: 2, status: 'pending', source_key: 'step:debt-load', detail: { metric: 'debt' }, baseline: { value: 50, unit: 'percent' }, target: { operator: '<=', value: 35 } },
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
