// routes/reset.js
// Serves /reset-password (the link from the reset email). Figma "Resetting
// password from Logging in": Create your password → Confirm your new password
// → Password reset successful.
//
// Security (test/reset-flow.test.js):
//  - the emailed token is never stored; users.reset_token holds its SHA-256
//    (lib/auth-tokens.js), so lookup-by-hash is not a timing side channel;
//  - tokens expire after 1 hour (routes/auth.js RESET_TOKEN_TTL);
//  - consumption is ONE atomic UPDATE (db/users.consumeResetToken) — single use
//    even under concurrent submits;
//  - after a reset every other session for that user is destroyed server-side;
//  - the page is no-store / no-referrer so the token doesn't leak via cache or
//    the Referer header.

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const { authLimiter } = require('../lib/rate-limiters');
const bcrypt = require('bcryptjs');

const users = require('../db/users');
const sessions = require('../db/sessions');
const { passwordStrengthError } = require('../lib/password-rules');
const { hashResetToken } = require('../lib/auth-tokens');
const { consumeAccountUnlock } = require('../db/account-unlock');
const { sendSecurityNotice } = require('../services/security-notice');

const INVALID_LINK = 'This reset link is invalid or has expired. Request a new one below.';

function noLeak(res) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
}

function render(res, locals) {
  noLeak(res);
  res.render('auth-reset-password', {
    layout: false, error: null, success: null, token: '', step: 'create', ...locals,
  });
}

async function showResetPage(req, res) {
  const { token } = req.query;
  if (!token) return res.redirect('/forgot-password');
  const user = await users.findUserByResetToken(hashResetToken(token));
  if (!user) return render(res, { token: '', error: INVALID_LINK });
  render(res, { token });
}

async function submitReset(req, res) {
  const token = typeof req.body.token === 'string' ? req.body.token : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const confirm = typeof req.body.confirm === 'string' ? req.body.confirm : '';
  const tokenHash = hashResetToken(token);
  if (!tokenHash) return render(res, { token: '', error: INVALID_LINK });

  // Same rules as sign-up (lib/password-rules.js), so a reset can't set a
  // password that sign-up would reject.
  const strengthError = passwordStrengthError(password);
  if (strengthError) return render(res, { token, error: strengthError, step: 'create' });
  // (The page checks this before submitting too; the password is never echoed
  // back, so a mismatch restarts at the Create step.)
  if (password !== confirm) {
    return render(res, { token, error: "Those passwords don't match. Please enter your new password again.", step: 'create' });
  }

  const pending = await users.findUserByResetToken(tokenHash);
  if (!pending) return render(res, { token: '', error: INVALID_LINK });

  // HEL-232: sign the account out everywhere else BEFORE the link is used up.
  // If that fails, stop: the password is unchanged and the link still works,
  // so the user can try again rather than leaving other sessions signed in.
  // If this browser is signed in as the same user, keep it.
  const keepSid = req.session && String(req.session.userId) === String(pending.id) ? req.sessionID : null;
  try {
    await sessions.destroyUserSessions(pending.id, keepSid);
  } catch (e) {
    console.error('[reset] could not revoke other sessions:', safeError(e));
    res.status(503);
    return render(res, { token, error: 'We couldn’t finish resetting your password. Please try again.', step: 'create' });
  }

  const hash = await bcrypt.hash(password, 12);
  const user = await users.consumeResetToken(tokenHash, hash);
  if (!user) return render(res, { token: '', error: INVALID_LINK });
  require('../lib/security-events').record(req, 'password_reset', { userId: user.id });
  // Keep this browser signed in only if it held the version this reset replaced.
  if (keepSid && (req.session.credentialVersion ?? 0) === user.credential_version - 1) {
    req.session.credentialVersion = user.credential_version;
  }
  // Second sweep for any session started with the old password while the new
  // one was hashing. The version check also covers sessions saved any later.
  sessions.destroyUserSessions(user.id, keepSid)
    .catch((e) => console.error('[reset] second session sweep failed:', safeError(e)));

  await sendSecurityNotice('password_changed', { userId: user.id, email: pending.email });

  render(res, { success: true, token: '' });
}

router.get('/reset-password', showResetPage);
router.post('/reset-password', authLimiter, submitReset);

const INVALID_UNLOCK_LINK = 'This unlock link is invalid or has expired. Try signing in again.';

function renderUnlock(res, { token = '', error = null, success = false } = {}) {
  noLeak(res);
  res.render('auth-unlock-account', { layout: false, token, error, success });
}

function showUnlockPage(req, res) {
  const token = req.query.token;
  if (!hashResetToken(token)) return renderUnlock(res, { error: INVALID_UNLOCK_LINK });
  renderUnlock(res, { token });
}

async function submitUnlock(req, res) {
  const tokenHash = hashResetToken(req.body?.token);
  try {
    if (!(tokenHash && await consumeAccountUnlock(tokenHash))) {
      return renderUnlock(res, { error: INVALID_UNLOCK_LINK });
    }
    renderUnlock(res, { success: true });
  } catch (error) {
    console.error('[auth] Account unlock failed:', safeError(error));
    res.status(500);
    renderUnlock(res, { error: 'We couldn’t unlock your account. Please try again.' });
  }
}

router.get('/unlock-account', showUnlockPage);
router.post('/unlock-account', authLimiter, submitUnlock);

module.exports = router;
module.exports._handlers = { showResetPage, submitReset, INVALID_LINK, showUnlockPage, submitUnlock };
