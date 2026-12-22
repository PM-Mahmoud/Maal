'use strict';
// services/financial-health.js
// Financial health page (Figma page 26) and the Home "Next steps" card.
// Loads the member's data, builds steps and score parts with the pure
// lib/health-steps.js, keeps the stored steps in step with it
// (db/recommendation-actions.js) and handles step changes. Every query is
// scoped to the session user. Dependencies are injectable for
// test/financial-health.test.js.

const { safeError } = require('../lib/safe-log');
const steps = require('../lib/health-steps');

const STATUSES = ['pending', 'in_progress', 'completed', 'dismissed'];
const TRANSITIONS = {
  pending: new Set(['in_progress', 'completed', 'dismissed']),
  in_progress: new Set(['pending', 'completed', 'dismissed']),
  dismissed: new Set(['pending']),
  completed: new Set(['pending']),
};
const DISMISS_REASONS = new Set(['not_applicable', 'dismissed']);
const CONTEXT_MAX = 500;

/**
 * The profile the score reads: user_profiles merged with the asset tables, the
 * age from a saved date of birth (Settings → Profile), and what the score
 * needs from transactions, budgets, history and the will builder. Every
 * surface that shows the score uses this, so they always agree.
 */
async function effectiveProfile(userId, today = new Date()) {
  const { getProfileByUserId } = require('../db/profiles');
  const assetsDb = require('../db/assets');
  const { ageFromDob } = require('../lib/profile-details');
  const { spendingFacts, chooseExpenses, profileFacts, yearGrowth } = require('../lib/score-inputs');
  const { netWorthOf } = require('../lib/score-formula');
  // An extra source that can't be read is left out of the score, never guessed.
  const optional = (label, promise) => promise.catch((e) => { console.error(`score ${label}:`, safeError(e)); return null; });
  const [row, summary, transactions, budgets, year, will] = await Promise.all([
    getProfileByUserId(userId),
    assetsDb.getAssetSummary(userId),
    optional('transactions', require('../db/transactions').getCashFlowTransactions(userId, 90)),
    optional('budgets', require('../db/budgets').listBudgets(userId)),
    optional('history', require('../db/account-snapshots').yearOnYearNetWorth(userId)),
    optional('will', require('../db/estate-will').getWill(userId)),
  ]);
  const merged = assetsDb.mergeAssetSummaryIntoProfile(row || {}, summary);
  const od = merged.onboarding_data && typeof merged.onboarding_data === 'object' ? merged.onboarding_data : {};
  const age = ageFromDob(od.date_of_birth);
  const spending = spendingFacts(transactions, { today, income: merged.annual_income });
  const { expenses, source, partial } = chooseExpenses({ spending, stated: merged.monthly_expenses, budgets });
  const effective = {
    ...merged,
    ...(age != null && !(Number(merged.age) > 0) ? { age } : {}),
    score_inputs: {
      expenses, expensesSource: source, expensesPartial: !!partial, spendShare: spending.share,
      netWorthGrowth: yearGrowth(year, netWorthOf(profileFacts(merged))),
      // A will only counts once it's signed; null when none was made here.
      willSigned: will ? will.status === 'signed' : null,
    },
  };
  return { row: row || {}, effective, will };
}

async function defaultContext(userId, today) {
  const { computeMaalScore } = require('../lib/maal-score');
  const au = require('../lib/au-constants');
  const [{ row, effective, will }, risk, investments] = await Promise.all([
    effectiveProfile(userId, today),
    require('../db/risk-profile').getRiskProfile(userId).then((r) => require('../lib/risk-profile').toClient(r && r.riskProfile)).catch(() => null),
    require('../db/assets').listInvestments(userId).catch(() => []),
  ]);
  return {
    row, profile: effective, score: computeMaalScore(effective, { today }), risk, investments, will,
    constants: au.getConstants(today), hecsRepayment: au.computeHecsRepayment, today,
  };
}

const defaultDeps = {
  db: () => require('../db/recommendation-actions'),
  context: defaultContext,
  history: async (userId, score) => {
    const snaps = require('../db/score-snapshots');
    if (score.hasData) await snaps.recordScoreSnapshot(userId, score).catch((e) => console.error('financial-health snapshot:', safeError(e)));
    const rows = await snaps.getScoreSnapshots(userId, 366);
    return { history: snaps.shapeScoreSnapshotHistory(rows), previous: snaps.previousMethodScore(rows) };
  },
};

function shapeStep(r) {
  const detail = r.detail && typeof r.detail === 'object' ? r.detail : {};
  return {
    id: String(r.id), source_key: r.source_key || null, title: r.title, description: r.description || '', category: r.category || 'general',
    status: STATUSES.includes(r.status) ? r.status : 'pending', rank_score: Number(r.rank_score) || 0,
    impact_score: Number(r.impact_score) || 3, urgency_score: Number(r.urgency_score) || 3,
    confidence_score: Number(r.confidence_score) || 3, effort_score: Number(r.effort_score) || 3,
    part: detail.part || null, lift: detail.lift == null ? null : Number(detail.lift), due: detail.due || null,
    about: detail.about || null, rows: Array.isArray(detail.rows) ? detail.rows : [], note: detail.note || null,
    considerations: Array.isArray(detail.considerations) ? detail.considerations : [], link: detail.link || null,
    source: detail.source || null, user_context: r.user_context || null, dismiss_reason: r.dismiss_reason || null,
    created_at: r.created_at || null, updated_at: r.updated_at || null, implemented_at: r.implemented_at || null,
    events: Array.isArray(r.events) ? r.events : [], outcomes: Array.isArray(r.outcomes) ? r.outcomes : [],
  };
}

/** Outcome for a step that tracks a score rule (savings months, debt %, …). */
function outcomeFor(step, rules, now) {
  const key = step.metric || (step.detail && step.detail.metric);
  if (!key) return null;
  const rule = (rules || []).find((x) => x.key === key);
  if (!rule || !rule.observed || rule.observed.value == null) return null;
  const value = Number(rule.observed.value);
  const baseline = Number(step.baseline && step.baseline.value);
  const target = step.target || rule.target || null;
  const raw = Number.isFinite(baseline) ? value - baseline : null;
  const delta = raw == null ? null : Math.round((target && target.operator === '<=' ? -raw : raw) * 100) / 100;
  const met = target ? (target.operator === '<=' ? value <= Number(target.value) : value >= Number(target.value)) : null;
  return {
    metric: key, value, unit: rule.observed.unit || null, baseline_value: Number.isFinite(baseline) ? baseline : null, delta, target,
    target_met: met, outcome_status: met === null ? 'measured' : met ? 'target_met' : 'progressing', measured_at: now,
  };
}

function createFinancialHealthService(deps = {}) {
  const d = { ...defaultDeps, ...deps };
  const db = typeof d.db === 'function' ? d.db() : d.db;
  const now = d.now || (() => new Date());

  async function sync(userId, ctx) {
    const at = now();
    const built = steps.buildSteps(ctx);
    const outcomes = {};
    const stored = await db.listRecommendations(userId);
    for (const key of built.resolved) {
      const row = stored.find((r) => r.source_key === key);
      const o = row && outcomeFor(row, ctx.score.rules, at);
      if (o) outcomes[key] = o;
    }
    await db.syncSteps(userId, built.steps, built.resolved, at, outcomes, built.cleared);
    return (await db.listRecommendations(userId)).map(shapeStep);
  }

  async function overview(userId) {
    const today = now();
    const ctx = await d.context(userId, today);
    const [list, { history, previous }] = await Promise.all([
      sync(userId, ctx),
      d.history(userId, ctx.score).catch((e) => { console.error('financial-health history:', safeError(e)); return { history: [], previous: null }; }),
    ]);
    const fpLib = require('../lib/financial-profile');
    const model = fpLib.readModel(ctx.row, { riskDone: !!(ctx.risk && ctx.risk.profile), riskLabel: ctx.risk ? ctx.risk.label : null, effective: ctx.profile, will: ctx.will });
    const od = ctx.row.onboarding_data && typeof ctx.row.onboarding_data === 'object' ? ctx.row.onboarding_data : {};
    const details = require('../lib/profile-details').detailsFromOnboardingData(od);
    return {
      updated_at: today.toISOString(),
      score: {
        score: ctx.score.score, band: ctx.score.band, hasData: !!ctx.score.hasData, pillars: ctx.score.pillars,
        methodology_version: ctx.score.methodology_version, history,
        measured: ctx.score.measured, total: ctx.score.total, capped: ctx.score.capped, needs: ctx.score.needs, started: ctx.score.started, previous,
        change: steps.scoreDelta(history, ctx.score.score, today, 31, ctx.score.pillars),
      },
      parts: steps.buildParts(ctx),
      steps: list,
      details: model,
      profile: {
        completed: model.completedCount, total: model.total,
        missing: model.sections.filter((s) => !model.done[s]),
        partner: details.partner ? details.partner.name : null,
        suburb: details.address && details.address.suburb ? `${details.address.suburb}${details.address.state ? ' ' + details.address.state : ''}` : null,
        retirement_age: Number(ctx.row.retirement_age) || null,
        expenses: (ctx.profile.score_inputs && ctx.profile.score_inputs.expenses) || Number(ctx.profile.monthly_expenses) || null,
        expenses_source: (ctx.profile.score_inputs && ctx.profile.score_inputs.expensesSource) || null,
      },
      // Smart Score: not built yet (sandbox integration pending). The page
      // shows it as Coming soon; it never names its provider.
      smart_score: { status: 'coming_soon' },
    };
  }

  async function refresh(userId) {
    const ctx = await d.context(userId, now());
    return sync(userId, ctx);
  }

  async function list(userId) {
    const rows = await db.listRecommendations(userId);
    return rows.map(shapeStep);
  }

  async function transition(userId, id, toStatus, reason) {
    const rec = await db.getRecommendation(userId, id);
    if (!rec) throw Object.assign(new Error('Step not found.'), { status: 404 });
    if (!STATUSES.includes(toStatus) || !TRANSITIONS[rec.status] || !TRANSITIONS[rec.status].has(toStatus)) {
      throw Object.assign(new Error('That change isn’t possible for this step.'), { status: 400 });
    }
    const at = now();
    let outcome = null;
    if (toStatus === 'completed') {
      try { outcome = outcomeFor(rec, (await d.context(userId, at)).score.rules, at); } catch (_) { outcome = null; }
    }
    const why = toStatus === 'dismissed' ? (DISMISS_REASONS.has(reason) ? reason : 'dismissed') : null;
    const updated = await db.recordTransition(userId, id, { from_status: rec.status, to_status: toStatus, occurred_at: at, reason: why }, outcome);
    return shapeStep(updated);
  }

  async function setContext(userId, id, text) {
    const clean = String(text == null ? '' : text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (clean.length > CONTEXT_MAX) throw Object.assign(new Error(`Keep it under ${CONTEXT_MAX} characters.`), { status: 400 });
    const updated = await db.setContext(userId, id, clean || null);
    if (!updated) throw Object.assign(new Error('Step not found.'), { status: 404 });
    return shapeStep(updated);
  }

  return { overview, refresh, list, transition, setContext };
}

let service = null;
const svc = () => (service || (service = createFinancialHealthService()));
function auth(req, res) {
  if (!req.session || !req.session.userId) { res.status(401).json({ error: 'Not authenticated' }); return false; }
  return true;
}
function fail(res, error, label, fallback) {
  if (!error.status) console.error(label, safeError(error));
  res.status(error.status || 500).json({ error: error.status ? error.message : fallback });
}
const validId = (id) => /^\d{1,18}$/.test(String(id || ''));

async function overviewHandler(req, res) {
  if (!auth(req, res)) return;
  try { res.json(await svc().overview(req.session.userId)); } catch (e) { fail(res, e, '/api/v1/financial-health:', 'Could not load your financial health.'); }
}
async function listHandler(req, res) {
  if (!auth(req, res)) return;
  try { res.json(await svc().list(req.session.userId)); } catch (e) { fail(res, e, '/api/v1/recommendation-actions:', 'Could not load your steps.'); }
}
async function refreshHandler(req, res) {
  if (!auth(req, res)) return;
  try { res.json(await svc().refresh(req.session.userId)); } catch (e) { fail(res, e, '/api/v1/recommendation-actions/refresh:', 'Could not refresh your steps.'); }
}
async function statusHandler(req, res) {
  if (!auth(req, res)) return;
  if (!validId(req.params.id)) return res.status(404).json({ error: 'Step not found.' });
  try { res.json(await svc().transition(req.session.userId, req.params.id, req.body && req.body.status, req.body && req.body.reason)); }
  catch (e) { fail(res, e, '/api/v1/recommendation-actions/status:', 'Could not update this step.'); }
}
async function contextHandler(req, res) {
  if (!auth(req, res)) return;
  if (!validId(req.params.id)) return res.status(404).json({ error: 'Step not found.' });
  try { res.json(await svc().setContext(req.session.userId, req.params.id, req.body && req.body.context)); }
  catch (e) { fail(res, e, '/api/v1/recommendation-actions/context:', 'Could not save your context.'); }
}

module.exports = {
  createFinancialHealthService, effectiveProfile, shapeStep, outcomeFor,
  overviewHandler, listHandler, refreshHandler, statusHandler, contextHandler,
};
