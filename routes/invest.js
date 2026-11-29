'use strict';
// routes/invest.js — JSON API for the Invest pages (redesign session 3).
// Scaffolded by the coordinator; owned by the Invest pages part agent.
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query must filter by
// req.session.userId in the SQL itself.

const express = require('express');

function createInvestRouter() {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/invest', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });
  // Endpoints go here, all under /v1/invest/..., e.g. router.get('/v1/invest/summary', ...)
  return router;
}

module.exports = createInvestRouter();
module.exports.createInvestRouter = createInvestRouter;
