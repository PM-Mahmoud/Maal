'use strict';
// routes/logos.js: HEL-195. Logo images served from HelloMaal, so members'
// browsers never call a logo provider (services/logos.js). Mounted at /api in
// server.js before routes/api.js.
//
//   GET /v1/logos?kind=ticker&q=CBA&exchange=ASX   → image/png (or jpeg/webp)
//   GET /v1/logos?kind=crypto&q=BTC
//   GET /v1/logos?kind=isin&q=AU000000VAS1
//   GET /v1/logos?kind=merchant&q=WOOLWORTHS%20METRO%201234
//
// 404 { error: 'no_logo' } when there is no logo, no key or an unknown name:
// the screen then shows its asset-class or category icon, never a letter.
// Signed-in members only. Never logs the requested value.

const express = require('express');
const { resolveLogoKey } = require('../lib/logo-keys');
const { safeError } = require('../lib/safe-log');

const WEEK_S = 7 * 24 * 3600;

function createLogosRouter({ service, limiter } = {}) {
  const router = express.Router();
  const logos = service || require('../services/logos').createLogoService();
  const limit = limiter || require('../lib/rate-limiters').logoLimiter;

  router.get('/v1/logos', limit, async (req, res) => {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    const q = req.query || {};
    const key = typeof q.kind === 'string' && typeof q.q === 'string'
      ? resolveLogoKey(q.kind, q.q, typeof q.exchange === 'string' ? q.exchange : undefined)
      : null;
    const none = () => {
      res.set('Cache-Control', 'private, max-age=3600');
      return res.status(404).json({ error: 'no_logo' });
    };
    if (!key) return none();
    try {
      const logo = await logos.getLogo(key);
      if (!logo) return none();
      res.set({
        'Content-Type': logo.contentType,
        'Cache-Control': `private, max-age=${WEEK_S}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      });
      return res.status(200).send(logo.image);
    } catch (error) {
      console.error('[logos] lookup failed:', safeError(error));
      return none();
    }
  });

  return router;
}

module.exports = createLogosRouter();
module.exports.createLogosRouter = createLogosRouter;
