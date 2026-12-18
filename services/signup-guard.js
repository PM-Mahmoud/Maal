'use strict';

// Checks run before any account is created or code is emailed, on every
// email sign-up route (/signup, /signup/email-code, /api/auth/signup).
// Returns null when the sign-up may go ahead, otherwise the message to show.

const { isDisposableEmail } = require('../lib/disposable-email');
const { verifyTurnstile } = require('../lib/turnstile');
const { clientIP } = require('../lib/origin-lock');

const DISPOSABLE_MESSAGE = 'Please use your everyday email address. Temporary inbox services can’t be used to sign up.';
const CHECK_FAILED_MESSAGE = 'We couldn’t confirm you’re not a bot. Please try again.';

async function signupBlockReason(req, email, deps = {}) {
  if (isDisposableEmail(email)) {
    console.warn('[signup] blocked: disposable_email');
    return DISPOSABLE_MESSAGE;
  }
  const body = req.body || {};
  const token = body['cf-turnstile-response'] || body.turnstileToken;
  const verify = deps.verifyTurnstile || verifyTurnstile;
  const result = await verify(token, clientIP(req));
  if (result.ok) return null;
  console.warn('[signup] blocked: turnstile');
  return CHECK_FAILED_MESSAGE;
}

module.exports = { signupBlockReason, DISPOSABLE_MESSAGE, CHECK_FAILED_MESSAGE };
