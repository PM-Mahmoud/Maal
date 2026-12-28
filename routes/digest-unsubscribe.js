/**
 * Daily summary unsubscribe route — owns: GET /unsubscribe/daily-summary?token=…
 * (shows a button) and POST (turns the email off), for the link in the email and
 * the one-click button in mail apps. No login, by law.
 * Does NOT own: token rules (lib/digest-unsubscribe.js), the setting itself
 * (lib/notification-prefs.js), waitlist emails (routes/waitlist-unsubscribe.js)
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { setNotificationPrefs } = require('../db/users');
const { userIdFromToken } = require('../lib/digest-unsubscribe');

function show(res, status, state, token = null) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
  res.status(status).render('waitlist-unsubscribe', { layout: false, list: 'daily-summary', state, token });
}

// GET only shows the button: email security scanners open links.
router.get('/', (req, res) => {
  const { token } = req.query;
  if (!userIdFromToken(token)) return show(res, 400, 'invalid');
  show(res, 200, 'ask', token);
});

// The page's button posts the token in the body, mail apps in the link.
router.post('/', async (req, res) => {
  const token = (req.body && req.body.token) || req.query.token;
  const userId = userIdFromToken(token);
  if (!userId) return show(res, 400, 'invalid');
  try {
    await setNotificationPrefs(userId, { daily_digest: false });
    show(res, 200, 'done');
  } catch (err) {
    console.error('[digest] Unsubscribe error:', safeError(err));
    show(res, 500, 'error', token);
  }
});

module.exports = router;
