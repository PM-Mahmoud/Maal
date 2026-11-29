'use strict';
// routes/market-watch.js — JSON API for the Market watch pages (redesign session 3).
// Scaffolded by the coordinator; owned by the Market watch pages part agent.
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query must filter by
// req.session.userId in the SQL itself.

const express = require('express');

function createMarketWatchRouter() {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/market-watch', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });
  // Endpoints go here, all under /v1/market-watch/..., e.g. router.get('/v1/market-watch/summary', ...)
  return router;
}

module.exports = createMarketWatchRouter();
module.exports.createMarketWatchRouter = createMarketWatchRouter;
