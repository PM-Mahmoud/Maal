/**
 * Waitlist unsubscribe route — owns: GET /waitlist/unsubscribe?token=… (shows a
 * button) and POST (unsubscribes), for the link in every waitlist email and the
 * one-click button in mail apps. No login, by law.
 * Does NOT own: token and link rules (lib/waitlist-unsubscribe.js), the table
 * (db/waitlist.js), member notification settings
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { unsubscribeByToken } = require('../db/waitlist');
const { isUnsubscribeToken } = require('../lib/waitlist-unsubscribe');

function show(res, status, state, token = null) {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' });
  res.status(status).render('waitlist-unsubscribe', { layout: false, state, token });
}

// GET only shows the button: email security scanners open links, and must not
// unsubscribe people by doing so.
router.get('/', (req, res) => {
  const token = req.query.token;
  if (!isUnsubscribeToken(token)) return show(res, 400, 'invalid');
  show(res, 200, 'ask', token);
});

// The page's button posts the token in the body. Mail apps post to the link
// itself, so theirs is in the query. Neither handler has the form rate limit:
// mail providers and offices share addresses, and a refused request is a lost
// unsubscribe. The token can't be guessed.
router.post('/', async (req, res) => {
  const token = (req.body && req.body.token) || req.query.token;
  if (!isUnsubscribeToken(token)) return show(res, 400, 'invalid');
  try {
    const found = await unsubscribeByToken(token);
    show(res, found ? 200 : 400, found ? 'done' : 'invalid');
  } catch (err) {
    console.error('[waitlist] Unsubscribe error:', safeError(err));
    show(res, 500, 'error', token);
  }
});

module.exports = router;
