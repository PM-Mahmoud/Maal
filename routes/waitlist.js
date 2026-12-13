/**
 * Waitlist route — owns: POST /api/waitlist (email signup + confirm-your-email send),
 * GET /api/waitlist/status (is signup invite-only right now?)
 * Does NOT own: user auth, invites (routes/admin.js), any other form submissions
 */
const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { saveWaitlistEmail } = require('../db/waitlist');
const { sendWaitlistConfirmation } = require('../services/email');
const gate = require('../lib/waitlist-gate');
const { newConfirmToken, confirmUrl } = require('../lib/waitlist-confirm');
const { publicEmailLimiter, formLimiter } = require('../lib/rate-limiters');
const { createRecipientThrottle } = require('../lib/recipient-throttle');
const recipientThrottle = createRecipientThrottle();

router.get('/status', (_req, res) => {
  res.json({ gated: gate.isGateOn() });
});

router.post('/', formLimiter, publicEmailLimiter, async (req, res) => {
  const body = req.body || {};
  const email = gate.normaliseEmail(body.email);
  if (!email) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
  }
  if (!gate.parseConsent(body.consent)) {
    return res.status(400).json({ ok: false, error: 'Please tick the box so we can email you your invite.' });
  }

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) || null : null;
  const rawScore = Number(body.score);
  const score = Number.isInteger(rawScore) && rawScore >= 0 && rawScore <= 100 ? rawScore : null;

  try {
    // Each address is capped per day. Decide before saving: a capped request
    // must not rotate the token, or it would kill the link in the last email
    // we did send.
    const mayEmail = recipientThrottle.allow(email);
    const confirm = mayEmail ? newConfirmToken() : null;

    const { confirmed } = await saveWaitlistEmail(email, {
      name,
      consent: true,
      source: gate.normaliseSource(body.source),
      score,
      confirmTokenHash: confirm && confirm.tokenHash,
      confirmExpiresAt: confirm && confirm.expiresAt,
    });

    if (confirmed) {
      // Owner already confirmed: nothing to send.
      return res.json({ ok: true, confirmed: true, message: 'You’re already on the waitlist.' });
    }

    // New or still unconfirmed: (re)send the confirm link.
    if (confirm) sendWaitlistConfirmation(email, { confirmUrl: confirmUrl(confirm.token) }).catch((err) => {
      console.error('[waitlist] Confirmation email failed:', safeError(err));
    });
    res.json({ ok: true, confirmed: false, message: 'Check your inbox and click the link we sent to confirm your email. You’re on the waitlist once you do.' });
  } catch (err) {
    console.error('[waitlist] Error:', safeError(err));
    res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
});

module.exports = router;
