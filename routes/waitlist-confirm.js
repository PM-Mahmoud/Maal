/**
 * Waitlist confirm route — owns: GET /waitlist/confirm?token=… (double opt-in
 * click-through from the "confirm your email" link).
 * Does NOT own: sending the link (routes/waitlist.js, routes/score.js), token
 * rules (lib/waitlist-confirm.js), the table (db/waitlist.js)
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { confirmByTokenHash } = require('../db/waitlist');
const { hashToken, isWellFormedToken } = require('../lib/waitlist-confirm');
const { formLimiter } = require('../lib/rate-limiters');

router.get('/', formLimiter, async (req, res) => {
  // Never cache or leak the token via Referer.
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
  const token = req.query.token;
  let ok = false;
  if (isWellFormedToken(token)) {
    try {
      ok = await confirmByTokenHash(hashToken(token));
    } catch (err) {
      console.error('[waitlist] Confirm error:', safeError(err));
      return res.status(500).render('waitlist-confirm', { layout: false, success: false });
    }
  }
  res.status(ok ? 200 : 400).render('waitlist-confirm', { layout: false, success: ok });
});

module.exports = router;
