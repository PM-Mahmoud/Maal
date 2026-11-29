'use strict';
// routes/estate-planning.js — JSON API for the Estate planning pages (redesign session 4).
// Scaffolded by the coordinator; owned by the Estate planning pages part agent.
// Mounted at /api in server.js BEFORE routes/api.js so the generic
// /v1/:table handler never sees these paths. Every query must filter by
// req.session.userId in the SQL itself.

const express = require('express');

function createEstatePlanningRouter() {
  const router = express.Router();
  // Only this part's prefix: never guard other /api paths.
  router.use('/v1/estate-planning', (req, res, next) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  });
  // Endpoints go here, all under /v1/estate-planning/..., e.g. router.get('/v1/estate-planning/summary', ...)
  return router;
}

module.exports = createEstatePlanningRouter();
module.exports.createEstatePlanningRouter = createEstatePlanningRouter;
