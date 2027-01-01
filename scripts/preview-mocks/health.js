'use strict';
// Static-preview mocks for Financial health (Stage 3, Figma page 26), kept in
// memory. Steps and parts run through the REAL pure builders
// (lib/health-steps.js, lib/maal-score.js) on the canonical sample member
// Alex Morgan. Referer ?fh=locked shows the no-data
// state, ?fh=partial a member without a score yet, ?fh=short one without the
// protection answers, ?fh=novalue one with a home loan but no home value, ?fh=typed one with no accounts, only typed answers, and
// ?fh=full goes back to Alex. A state stays until the next ?fh=, and saving the
// Financial profile changes it, so the guided questions can be walked through.
const express = require('express');
const { computeMaalScore } = require('../../lib/maal-score');
const { getConstants, computeHecsRepayment } = require('../../lib/au-constants');
const { readModel, validateSection, mergeSection } = require('../../lib/financial-profile');
const risk = require('../../lib/risk-profile');
const { buildSteps, buildParts, buildAbout, markOpen, scoreDelta } = require('../../lib/health-steps');

const PROFILE = {
  annual_income: 95000, super_balance: 79228, investment_portfolio: 80082, property_value: 0, hecs_balance: 18200,
  total_debt: 0, cash_savings: 43210,
  score_detail: { homeLoan: 0, homeRepayments: 0, cards: 0, hecs: 18200, debt: 0, debtRepayments: 0, rent: 0, cardRows: [], partnerDebts: false, householdMoney: false,
    cashRecorded: true, superRecorded: true, debtsRecorded: true, anyProperty: false, homeRecorded: false, homeValue: 0, ownHomeLoan: 0, anyRecorded: true },
  monthly_expenses: 3500, retirement_age: 67, completed_onboarding: true, age: 34,
  onboarding_data: {
    employment_status: 'full_time', date_of_birth: '1992-03-14', partner: { name: 'Sam Morgan' }, address: { suburb: 'Surry Hills', state: 'NSW' },
    financial_profile: { sg_rate: 12, life_cover: true, income_protection: false, tpd: false, private_hospital: true, will: false, epoa: false,
      credit_card: false, bnpl: false, car_loan: false,
      completed: { income_tax: '2026-12-01', super_savings: '2026-12-01', insurance: '2026-12-01', dependants: '2026-12-01' } },
  },
};
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

let rows = null;
function ctx(profile = PROFILE) {
  const today = new Date();
  const score = computeMaalScore(profile);
  return { profile, row: profile, score, today, constants: getConstants(today), hecsRepayment: computeHecsRepayment,
    risk: riskResult, investments: [{ kind: 'stock', value: 73700 }, { kind: 'etf', value: 6382 }], will: null };
}
function steps() {
  if (rows) return rows;
  const built = buildSteps(ctx()).steps;
  rows = built.map((s, i) => ({
    id: String(i + 1), source_key: s.source_key, title: s.title, description: s.description, category: s.category,
    status: 'pending', rank_score: s.rank_score, impact_score: s.impact, urgency_score: s.urgency, confidence_score: s.confidence, effort_score: s.effort,
    part: s.part, lift: s.lift, due: s.due, about: s.about || null, rows: s.rows, note: s.note, considerations: s.considerations, link: s.link,
    source: s.source, user_context: null, dismiss_reason: null, created_at: ago(30), updated_at: ago(0), implemented_at: null, events: [], outcomes: [],
  }));
  rows.push(
    { ...rows[0], id: '90', source_key: 'step:budget', title: 'Set a monthly budget', description: '', category: 'savings', part: 'savings', status: 'completed', implemented_at: ago(12), outcomes: [{ target_met: true }], rank_score: 0 },
    { ...rows[0], id: '91', source_key: 'step:super-link', title: 'Link your super account', description: '', category: 'super', part: 'super', status: 'completed', implemented_at: ago(26), outcomes: [{ target_met: true }], rank_score: 0 },
  );
  return rows;
}
let riskResult = null;
let current = 'full';
const saved = {};
/** The member for the last ?fh= state asked for, with anything saved since. */
function member(req) {
  const asked = (/[?&]fh=(\w+)/.exec(req.headers.referer || '') || [])[1];
  if (asked) current = asked;
  if (!saved[current]) saved[current] = seed(current);
  return saved[current];
}
function seed(kind) {
  const od = PROFILE.onboarding_data;
  const fp = { ...od.financial_profile };
  if (kind.startsWith('locked')) return { onboarding_data: {} };
  if (kind === 'typed') return { annual_income: 95000, monthly_expenses: 3500, onboarding_data: { employment_status: 'full_time', date_of_birth: '1992-03-14', financial_profile: { has_partner: false, cash_estimate: 12000 } } };
  // A home loan with no home value: wealth waits for it.
  if (kind === 'novalue') return { ...PROFILE, onboarding_data: { ...od, financial_profile: { ...fp, housing: 'mortgage', home_loan: 420000 } } };
  if (kind === 'short') { delete fp.income_protection; delete fp.will; }
  if (kind === 'partial') return { ...PROFILE, monthly_expenses: 0, onboarding_data: { ...od, financial_profile: { ...fp, car_loan: undefined, will: undefined } } };
  return { ...PROFILE, onboarding_data: { ...od, financial_profile: fp } };
}
const ageOf = (p) => require('../../lib/profile-details').ageFromDob(p.onboarding_data.date_of_birth);
const withAge = (p) => ({ ...p, age: ageOf(p) || p.age });
const details = (p) => readModel(p, { riskDone: !!riskResult, riskLabel: riskResult && riskResult.label, effective: withAge(p), will: null });

module.exports = function registerHealthMocks(app) {
  app.get('/api/v1/financial-profile', (req, res) => res.json(details(member(req))));
  app.put('/api/v1/financial-profile/:section', express.json(), (req, res) => {
    const p = member(req);
    const v = validateSection(req.params.section, req.body || {});
    if (v.errors.section) return res.status(404).json({ error: 'Unknown section.' });
    if (Object.keys(v.errors).length) return res.status(400).json({ error: 'Check the highlighted fields.', fields: v.errors });
    const od = { ...p.onboarding_data, ...v.top };
    od.financial_profile = mergeSection(od.financial_profile, req.params.section, v.fp, new Date().toISOString());
    saved[current] = { ...p, ...v.cols, onboarding_data: od };
    res.json(details(saved[current]));
  });
  app.get('/api/v1/risk-profile', (_req, res) => res.json({ questions: risk.publicQuestions(), result: riskResult, ageBand: null }));
  app.post('/api/v1/risk-profile', express.json(), (req, res) => {
    riskResult = risk.toClient(risk.buildRecord(req.body.answers, new Date()));
    res.json({ result: riskResult });
  });
  app.get('/api/v1/financial-health', (req, res) => {
    const p = member(req);
    const c = ctx(withAge(p));
    const model = details(p);
    const parts = Object.fromEntries(c.score.pillars.map((p) => [p.key, p.score]));
    const history = c.score.score === null ? [] : [-8, -6, -4, -3, 0].map((d, i) => ({ value: c.score.score + d, at: ago((4 - i) * 7), parts: { ...parts, savings: (parts.savings || 0) + d * 3 } }));
    res.json({
      updated_at: new Date().toISOString(),
      score: { ...c.score, history, change: scoreDelta(history, c.score.score, c.today, 31, c.score.pillars), previous: current !== 'full' ? null : { score: 64, at: ago(29) } },
      parts: buildParts(c).map((x) => ({ ...x, inputs: markOpen(x.inputs, model.missing) })), about: markOpen(buildAbout(c), model.missing), steps: steps(),
      details: model,
      profile: { completed: model.completedCount, total: model.total, missing: model.sections.filter((s) => !model.done[s]), partner: model.partner && model.partner.name, suburb: p.annual_income ? 'Surry Hills NSW' : null, retirement_age: 67, expenses: Number(c.profile.monthly_expenses) || null, expenses_source: Number(c.profile.monthly_expenses) ? 'stated' : null },
    });
  });
  app.get('/api/v1/recommendation-actions', (_req, res) => res.json(steps()));
  app.post('/api/v1/recommendation-actions/refresh', (_req, res) => res.json(steps()));
  app.post('/api/v1/recommendation-actions/:id/status', express.json(), (req, res) => {
    const s = steps().find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Step not found.' });
    s.status = req.body.status;
    s.dismiss_reason = s.status === 'dismissed' ? (req.body.reason || 'dismissed') : null;
    s.implemented_at = s.status === 'completed' ? new Date().toISOString() : null;
    res.json(s);
  });
  app.put('/api/v1/recommendation-actions/:id/context', express.json(), (req, res) => {
    const s = steps().find((x) => x.id === req.params.id);
    if (!s) return res.status(404).json({ error: 'Step not found.' });
    s.user_context = String(req.body.context || '').slice(0, 500) || null;
    res.json(s);
  });
};
