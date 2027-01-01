'use strict';
// Memberships bought inside the iPhone app (services/app-store.js).
//   POST /api/v1/app-store/purchases   the app sends a purchase or a restore
//   POST /app-store/notifications      Apple's server: renewals, refunds, endings
//
// The app's key can use the first one. It can only hand over a purchase Apple
// has already signed and taken payment for: it can't start, change or cancel
// anything, and Stripe's routes stay closed to it.
const express = require('express');
const { safeError } = require('../lib/safe-log');
const { isEnabled, appleId } = require('../lib/app-store');

const ANSWERS = {
  off: [503, 'Buying in the app isn’t available right now.'],
  busy: [503, 'We couldn’t check your purchase just now. We’ll try again shortly.'],
  invalid: [422, 'We couldn’t confirm this purchase. Please contact support.'],
  other_account: [409, 'This Apple purchase belongs to another HelloMaal account.'],
};

function createAppStoreRouters({
  store = require('../services/app-store').appStore,
  membershipHandler = require('./billing').membershipHandler,
  limiter = require('../lib/rate-limiters').appStorePurchaseLimiter,
} = {}) {
  const api = express.Router();
  const webhook = express.Router();

  function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  }

  api.post('/v1/app-store/purchases', requireAuth, limiter, async (req, res) => {
    let state;
    try {
      state = await store().recordPurchase(req.session.userId, req.session.email, req.body && req.body.signedTransaction);
    } catch (err) {
      const [status, error] = ANSWERS[err && err.code] || [];
      if (status) return res.status(status).json({ error, code: err.code });
      console.error('[app-store] purchase not saved:', safeError(err));
      return res.status(503).json({ error: ANSWERS.busy[1], code: 'busy' });
    }
    // The purchase is saved. The details are for show, so failing to read them
    // must not make the app send the purchase again.
    const reply = { status() { return this; }, json(summary) { res.json({ ok: true, state, membership: summary && !summary.error ? summary : null }); } };
    return membershipHandler(req, reply);
  });

  webhook.post('/notifications', express.json({ limit: '200kb' }), async (req, res) => {
    // Turned off after people have bought: stop selling, but keep hearing about renewals and refunds.
    if (!isEnabled() && !appleId()) return res.status(404).json({ error: 'Not found' });
    try {
      const outcome = await store().handleNotification(req.body && req.body.signedPayload);
      console.log(`[app-store] notification handled: ${outcome}`);
      return res.json({ received: true });
    } catch (err) {
      if (err && err.code === 'invalid') return res.status(400).json({ error: 'Not a valid App Store message' });
      console.error('[app-store] notification failed, Apple will send it again:', safeError(err));
      return res.status(503).json({ error: 'Please send this again' });
    }
  });

  return { api, webhook };
}

// The default export is the /api half, mounted like the other API routers.
const { api, webhook } = createAppStoreRouters();
module.exports = api;
module.exports.webhook = webhook;
module.exports.createAppStoreRouters = createAppStoreRouters;
