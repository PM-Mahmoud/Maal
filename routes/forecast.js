'use strict';
// routes/forecast.js — JSON API for the Forecast pages (redesign session 3,
// HEL-150 Forecast, HEL-151 Creating a forecast, HEL-152 Adding an event).
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query filters by
// req.session.userId in the SQL itself (db/forecast.js).
//
//   GET    /v1/forecast                    → { scenarios, setup }
//   POST   /v1/forecast/project            { settings, events } → projection (nothing saved)
//   GET    /v1/forecast/scenarios/:id      → { scenario, projection }
//   POST   /v1/forecast/scenarios          { name?, settings, events } → { scenario, projection }
//   PUT    /v1/forecast/scenarios/:id      { name?, settings?, events?, isPrimary? } → { scenario, projection }
//   DELETE /v1/forecast/scenarios/:id      → { ok }
//   POST   /v1/forecast/summary            { settings, events } → { text, source } (metered AI; 402)

const express = require('express');
const { safeError } = require('../lib/safe-log');
const { CAP_REACHED } = require('../lib/ai-usage');
const { sydneyDate } = require('../lib/market-brief');
const { project } = require('../lib/forecast-engine');
const scenario = require('../lib/forecast-scenario');
const { engineSummary, acceptAiSummary, summaryPrompt, withSummary } = require('../lib/forecast-summary');

function defaultDeps() {
  return {
    db: require('../db/forecast'),
    now: () => sydneyDate(),
    complete: (messages, opts) => require('../services/advisor').complete(messages, opts),
    hasAdvisor: () => require('../services/advisor').hasAdvisor(),
    gateAi: gateAdvisorUsage,
  };
}

// Same metering as routes/api.js gateMonthlyAiUsage: one AI summary counts as
// one Ask Maal message. Sends the 402 itself and returns false when over. At the
// daily spend cap it throws CAP_REACHED before the message is taken (HEL-414).
async function gateAdvisorUsage(req, res) {
  const planLimits = require('../lib/plan-limits');
  const usageDb = require('../db/usage');
  const access = require('../services/access');
  const { findUserById } = require('../db/users');
  const feature = 'advisor_messages';
  const user = await findUserById(req.session.userId);
  const acc = await access.forUser(user);
  const plan = acc.plan;
  const limit = planLimits.limitForAccess(acc, feature);
  const p = planLimits.normalizePlan(plan);
  const deny = (used) => res.status(402).json({
    error: planLimits.upgradeMessage(plan, feature, { trial: planLimits.isTrialAccess(acc) }), code: 'usage_limit', trialEnded: p === 'free', upgrade: true,
    upgradeUrl: '/app/settings/membership', feature, plan: p, limit: p === 'member' ? null : limit, used: p === 'member' ? null : used,
  });
  if (limit <= 0) { deny(0); return false; }
  await require('../services/ai-usage').assertUnderCap('forecast_summary');
  try {
    if ((await usageDb.incrementIfUnder(access.usageOwner(acc, req.session.userId), feature, limit)) === null) { deny(limit); return false; }
  } catch (e) {
    console.error('[forecast] metering failed open:', safeError(e));
  }
  return true;
}

function badRequest(res, errors) {
  return res.status(400).json({ error: 'Check the highlighted fields.', fields: errors });
}

/** Validates { name?, settings, events } from a request body. */
function parseScenario(body, asOf, { partial = false } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const errors = {};
  if (!partial || b.settings !== undefined) {
    const v = scenario.validateSettings(b.settings, { asOf });
    out.settings = v.settings;
    if (Object.keys(v.errors).length) errors.settings = v.errors;
  }
  if (!partial || b.events !== undefined) {
    const v = scenario.validateEvents(b.events || [], { asOf });
    out.events = v.events;
    if (Object.keys(v.errors).length) errors.events = v.errors;
  }
  if (b.name !== undefined) {
    const name = typeof b.name === 'object' ? '' : String(b.name || '').trim().slice(0, 60);
    if (!name) errors.name = 'Give the scenario a name.';
    out.name = name;
  }
  return { ...out, errors };
}

const validId = (id) => /^\d{1,18}$/.test(String(id));

function createForecastRouter(overrides = {}) {
  const deps = { ...defaultDeps(), ...overrides };
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/forecast', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });
  router.use('/v1/forecast', express.json({ limit: '100kb' }));

  const project_ = (records, settings, events, asOf) => project(scenario.engineInput(records, settings, events, { asOf }));
  const run = (records, settings, events, asOf) => withSummary(project_(records, settings, events, asOf));
  // Stored rows are re-validated so a projection never runs on stale shapes.
  const runStored = (records, s, asOf) => run(records,
    scenario.validateSettings(s.settings, { asOf }).settings, scenario.validateEvents(s.events, { asOf }).events, asOf);

  router.get('/v1/forecast', async (req, res) => {
    try {
      const asOf = deps.now();
      const [scenarios, records] = await Promise.all([deps.db.listScenarios(req.session.userId), deps.db.loadRecords(req.session.userId)]);
      res.json({ scenarios, setup: scenario.buildSetup(records, { asOf }) });
    } catch (e) {
      console.error('/api/v1/forecast error:', safeError(e));
      res.status(500).json({ error: 'Could not load your forecast.' });
    }
  });

  router.post('/v1/forecast/project', async (req, res) => {
    try {
      const asOf = deps.now();
      const p = parseScenario(req.body, asOf);
      if (Object.keys(p.errors).length) return badRequest(res, p.errors);
      const records = await deps.db.loadRecords(req.session.userId);
      res.json(run(records, p.settings, p.events, asOf));
    } catch (e) {
      console.error('/api/v1/forecast/project error:', safeError(e));
      res.status(500).json({ error: 'Could not calculate your forecast.' });
    }
  });

  router.get('/v1/forecast/scenarios/:id', async (req, res) => {
    if (!validId(req.params.id)) return res.status(404).json({ error: 'Scenario not found.' });
    try {
      const asOf = deps.now();
      const [found, records] = await Promise.all([deps.db.getScenario(req.session.userId, req.params.id), deps.db.loadRecords(req.session.userId)]);
      if (!found) return res.status(404).json({ error: 'Scenario not found.' });
      res.json({ scenario: found, projection: runStored(records, found, asOf) });
    } catch (e) {
      console.error('/api/v1/forecast/scenarios/:id error:', safeError(e));
      res.status(500).json({ error: 'Could not load this scenario.' });
    }
  });

  router.post('/v1/forecast/scenarios', async (req, res) => {
    try {
      const asOf = deps.now();
      const p = parseScenario(req.body, asOf);
      if (Object.keys(p.errors).length) return badRequest(res, p.errors);
      const userId = req.session.userId;
      // Atomic count-and-insert: concurrent creates cannot both pass the cap.
      const created = await deps.db.createScenarioIfUnder(userId, { name: p.name, settings: p.settings, events: p.events }, scenario.MAX_SCENARIOS);
      if (!created) return res.status(409).json({ error: `You can keep up to ${scenario.MAX_SCENARIOS} scenarios. Delete one to add another.` });
      const records = await deps.db.loadRecords(userId);
      res.status(201).json({ scenario: created, projection: run(records, p.settings, p.events, asOf) });
    } catch (e) {
      console.error('/api/v1/forecast/scenarios POST error:', safeError(e));
      res.status(500).json({ error: 'Could not save this scenario.' });
    }
  });

  router.put('/v1/forecast/scenarios/:id', async (req, res) => {
    if (!validId(req.params.id)) return res.status(404).json({ error: 'Scenario not found.' });
    try {
      const asOf = deps.now();
      const p = parseScenario(req.body, asOf, { partial: true });
      if (Object.keys(p.errors).length) return badRequest(res, p.errors);
      const userId = req.session.userId;
      let updated = await deps.db.updateScenario(userId, req.params.id, { name: p.name, settings: p.settings, events: p.events });
      if (!updated) return res.status(404).json({ error: 'Scenario not found.' });
      // "Set as default": only turning it on is meaningful (one default always exists).
      if (req.body && req.body.isPrimary === true && !updated.isPrimary) updated = (await deps.db.setPrimary(userId, req.params.id)) || updated;
      const records = await deps.db.loadRecords(userId);
      res.json({ scenario: updated, projection: runStored(records, updated, asOf) });
    } catch (e) {
      console.error('/api/v1/forecast/scenarios PUT error:', safeError(e));
      res.status(500).json({ error: 'Could not save this scenario.' });
    }
  });

  router.delete('/v1/forecast/scenarios/:id', async (req, res) => {
    if (!validId(req.params.id)) return res.status(404).json({ error: 'Scenario not found.' });
    try {
      const ok = await deps.db.deleteScenario(req.session.userId, req.params.id);
      if (!ok) return res.status(404).json({ error: 'Scenario not found.' });
      res.json({ ok: true });
    } catch (e) {
      console.error('/api/v1/forecast/scenarios DELETE error:', safeError(e));
      res.status(500).json({ error: 'Could not delete this scenario.' });
    }
  });

  // AI wording of the engine summary. Falls back to the engine text whenever
  // the model is missing, fails, or uses a number the engine did not produce.
  router.post('/v1/forecast/summary', async (req, res) => {
    try {
      const asOf = deps.now();
      const p = parseScenario(req.body, asOf);
      if (Object.keys(p.errors).length) return badRequest(res, p.errors);
      const records = await deps.db.loadRecords(req.session.userId);
      const projection = project_(records, p.settings, p.events, asOf);
      const fallback = engineSummary(projection);
      if (!deps.hasAdvisor()) return res.json({ text: fallback, source: 'engine' });
      try {
        if (!(await deps.gateAi(req, res))) return undefined;
      } catch (e) {
        if (e?.code !== CAP_REACHED) throw e;
        return res.json({ text: fallback, source: 'engine' });
      }
      let text = null;
      try {
        text = await deps.complete(summaryPrompt(projection), { feature: 'forecast_summary', role: 'cheap', maxTokens: 220 });
      } catch (e) {
        console.error('[forecast] summary model failed:', safeError(e));
      }
      if (typeof text === 'string' && acceptAiSummary(text, projection)) return res.json({ text: text.trim(), source: 'ai' });
      res.json({ text: fallback, source: 'engine' });
    } catch (e) {
      console.error('/api/v1/forecast/summary error:', safeError(e));
      res.status(500).json({ error: 'Could not summarise your forecast.' });
    }
  });

  return router;
}

module.exports = createForecastRouter();
module.exports.createForecastRouter = createForecastRouter;
module.exports.parseScenario = parseScenario;
