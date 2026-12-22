'use strict';
// iPhone app log-in, JSON half (mounted at /api). The flow is in lib/app-sign-in.js.
//   POST   /app-sign-in/token      swap a code for the app's key
//   POST   /app-sign-in/sign-out   end the key the request came with
//   GET    /v1/app-sign-ins        Settings: this member's signed-in iPhones
//   DELETE /v1/app-sign-ins/:id    Settings: sign one of them out
const express = require('express');
const { safeError } = require('../lib/safe-log');
const appSignIn = require('../lib/app-sign-in');

function createAppSignInApiRouter({
  db = require('../db/app-sign-in'),
  limiter = require('../lib/rate-limiters').appSignInLimiter,
  securityEvents = require('../lib/security-events'),
} = {}) {
  const router = express.Router();

  function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  }

  function fail(res, where, err) {
    console.error(`[app-sign-in] ${where} failed:`, safeError(err));
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }

  router.post('/app-sign-in/token', limiter, async (req, res) => {
    if (!appSignIn.isEnabled()) return res.status(404).json({ error: 'Not found' });
    res.set('Cache-Control', 'no-store');
    const { code, code_verifier: verifier, device_name: device } = req.body || {};
    // One answer for every bad code, so a guess learns nothing.
    const refuse = () => res.status(400).json({ error: 'That log-in has expired. Please try again.', code: 'invalid_code' });
    if (!appSignIn.matches(appSignIn.CODE_RE, code) || !appSignIn.matches(appSignIn.VERIFIER_RE, verifier)) return refuse();
    try {
      const key = appSignIn.createKey();
      const signIn = await db.redeemCode({
        codeHash: appSignIn.hash(code), challenge: appSignIn.challengeFor(verifier),
        keyHash: appSignIn.hash(key), deviceName: appSignIn.deviceName(device),
      });
      if (!signIn) return refuse();
      securityEvents.record(req, 'sign_in', { userId: signIn.userId, method: 'iphone_app' });
      res.json({ key });
    } catch (err) { fail(res, 'code swap', err); }
  });

  router.post('/app-sign-in/sign-out', requireAuth, async (req, res) => {
    if (!req.appSignIn) return res.status(400).json({ error: 'This only signs out the iPhone app.' });
    try {
      await db.remove(req.session.userId, req.appSignIn.id);
      securityEvents.record(req, 'sign_out', { userId: req.session.userId, method: 'iphone_app' });
      res.json({ ok: true });
    } catch (err) { fail(res, 'sign out', err); }
  });

  router.get('/v1/app-sign-ins', requireAuth, async (req, res) => {
    if (!appSignIn.isEnabled()) return res.json({ enabled: false, devices: [] });
    try {
      const rows = await db.listForUser(req.session.userId);
      res.json({
        enabled: true,
        devices: rows.map((r) => ({
          id: String(r.id), name: r.device_name, signedInAt: r.created_at, lastUsedAt: r.last_used_at,
          current: !!req.appSignIn && req.appSignIn.id === String(r.id),
        })),
      });
    } catch (err) { fail(res, 'list', err); }
  });

  router.delete('/v1/app-sign-ins/:id', requireAuth, async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.id)) return res.status(404).json({ error: 'That iPhone isn’t signed in.' });
    try {
      if (!await db.remove(req.session.userId, req.params.id)) return res.status(404).json({ error: 'That iPhone isn’t signed in.' });
      securityEvents.record(req, 'sign_out', { userId: req.session.userId, method: 'iphone_app' });
      res.json({ ok: true });
    } catch (err) { fail(res, 'remote sign out', err); }
  });

  return router;
}

module.exports = createAppSignInApiRouter();
module.exports.createAppSignInApiRouter = createAppSignInApiRouter;
