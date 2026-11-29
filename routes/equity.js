'use strict';
// routes/equity.js — JSON API for the Equity pages (redesign session 3).
// Scaffolded by the coordinator; owned by the Equity pages part agent.
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query must filter by
// req.session.userId in the SQL itself.

const express = require('express');

function createEquityRouter() {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/equity', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });
  // Endpoints go here, all under /v1/equity/..., e.g. router.get('/v1/equity/summary', ...)
  return router;
}

module.exports = createEquityRouter();
module.exports.createEquityRouter = createEquityRouter;
