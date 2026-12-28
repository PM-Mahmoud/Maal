/**
 * Waitlist confirm route — owns: GET /waitlist/confirm?token=… (shows a confirm
 * button) and POST /waitlist/confirm (confirms) for the double opt-in link.
 * Does NOT own: sending the link (routes/waitlist.js, routes/score.js), token
 * rules (lib/waitlist-confirm.js), the table (db/waitlist.js)
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { confirmByTokenHash } = require('../db/waitlist');
const { hashToken, isWellFormedToken } = require('../lib/waitlist-confirm');
const { formLimiter } = require('../lib/rate-limiters');

// Never cache or leak the token via Referer.
function noStore(res) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
}

// GET only shows a "Confirm my email" button. Email security scanners often
// pre-fetch links, so a GET must never confirm on the owner's behalf.
router.get('/', formLimiter, (req, res) => {
  noStore(res);
  const token = req.query.token;
  if (!isWellFormedToken(token)) return res.status(400).render('waitlist-confirm', { layout: false, success: false });
  res.render('waitlist-confirm', { layout: false, pending: true, token });
});

// POST (the button) does the confirming.
router.post('/', formLimiter, async (req, res) => {
  noStore(res);
  const token = req.body && req.body.token;
  let entry = null;
  if (isWellFormedToken(token)) {
    try {
      entry = await confirmByTokenHash(hashToken(token));
    } catch (err) {
      console.error('[waitlist] Confirm error:', safeError(err));
      return res.status(500).render('waitlist-confirm', { layout: false, success: false });
    }
  }
  // Already invited: no second invite email is coming, so send them to sign up.
  res.status(entry ? 200 : 400).render('waitlist-confirm', { layout: false, success: !!entry, invited: !!entry && entry.status === 'invited' });
});

module.exports = router;
