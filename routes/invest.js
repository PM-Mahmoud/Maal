'use strict';
// routes/invest.js — JSON API for the Invest pages (redesign session 3).
// Scaffolded by the coordinator; owned by the Invest pages part agent.
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query filters by
// req.session.userId in the SQL itself (db/invest-holdings.js).

const express = require('express');
const { safeError } = require('../lib/safe-log');

function defaultService() {
  const rp = require('../lib/risk-profile');
  const riskDb = require('../db/risk-profile');
  return require('../services/invest-portfolio').createInvestService({
    db: require('../db/invest-holdings'),
    market: require('../services/invest-market'),
    riskProfile: async (userId) => {
      const { riskProfile } = await riskDb.getRiskProfile(userId);
      const result = riskProfile ? rp.toClient(riskProfile) : null;
      if (!result || !result.profile) return null;
      const info = rp.PROFILE_INFO[result.profile] || {};
      return { profile: result.profile, label: info.label, summary: info.summary, taken_at: result.completed_at || null };
    },
  });
}

function createInvestRouter(getService = defaultService) {
  const router = express.Router();
  let service = null;
  const svc = () => (service = service || getService());

  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/invest', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });

  const live = (req) => req.query.live === '1' || req.query.live === 'true';

  router.get('/v1/invest/overview', async (req, res) => {
    try {
      res.json(await svc().overview(req.session.userId, { range: String(req.query.range || '1M'), live: live(req) }));
    } catch (e) {
      console.error('/api/v1/invest/overview error:', safeError(e));
      res.status(500).json({ error: 'Could not load your investments.' });
    }
  });

  router.get('/v1/invest/holdings', async (req, res) => {
    try {
      res.json(await svc().holdingsList(req.session.userId, { live: live(req) }));
    } catch (e) {
      console.error('/api/v1/invest/holdings error:', safeError(e));
      res.status(500).json({ error: 'Could not load your holdings.' });
    }
  });

  router.get('/v1/invest/benchmarks', async (req, res) => {
    try {
      res.json(await svc().benchmarks(req.session.userId, { range: String(req.query.range || '1M') }));
    } catch (e) {
      console.error('/api/v1/invest/benchmarks error:', safeError(e));
      res.status(500).json({ error: 'Could not load benchmark returns.' });
    }
  });

  router.get('/v1/invest/symbols', async (req, res) => {
    try {
      res.json(await require('../services/invest-market').searchSymbols(String(req.query.q || '')));
    } catch (e) {
      console.error('/api/v1/invest/symbols error:', safeError(e));
      res.json([]);
    }
  });

  router.post('/v1/invest/holdings', express.json(), async (req, res) => {
    try {
      const result = await svc().addManualHolding(req.session.userId, req.body || {});
      if (result.errors) return res.status(400).json({ error: Object.values(result.errors)[0], fields: result.errors });
      res.status(201).json(result);
    } catch (e) {
      console.error('/api/v1/invest/holdings POST error:', safeError(e));
      res.status(500).json({ error: 'Could not add this holding. Please try again.' });
    }
  });

  router.put('/v1/invest/holdings/:id', express.json(), async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid holding.' });
    try {
      const result = await svc().updateManualHolding(req.session.userId, req.params.id, req.body || {});
      if (!result) return res.status(404).json({ error: 'Holding not found.' });
      if (result.errors) return res.status(400).json({ error: Object.values(result.errors)[0], fields: result.errors });
      res.json(result);
    } catch (e) {
      console.error('/api/v1/invest/holdings PUT error:', safeError(e));
      res.status(500).json({ error: 'Could not save this holding. Please try again.' });
    }
  });

  router.delete('/v1/invest/holdings/:id', async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid holding.' });
    try {
      const removed = await svc().deleteManualHolding(req.session.userId, req.params.id);
      if (!removed) return res.status(404).json({ error: 'Holding not found.' });
      res.json({ ok: true });
    } catch (e) {
      console.error('/api/v1/invest/holdings DELETE error:', safeError(e));
      res.status(500).json({ error: 'Could not remove this holding.' });
    }
  });

  return router;
}

module.exports = createInvestRouter();
module.exports.createInvestRouter = createInvestRouter;
