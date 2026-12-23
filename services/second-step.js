'use strict';
// services/second-step.js — the emailed code a two-step account needs after a
// correct password or a Google log-in. Emails the code and marks this browser
// as having passed the first step; POST /verify-email (routes/auth.js) then
// finishes the log-in. The session keeps the names it had when a password was
// the only first step (twoFactorPasswordUserId): db/sessions.js reads them.

const { randomInt } = require('node:crypto');
const users = require('../db/users');
const otpEmail = require('./auth-otp-email');
const { safeError } = require('../lib/safe-log');

const CODE_TTL_MS = 10 * 60 * 1000;

/** user needs id, email, name and credential_version. via: 'credentials' | 'google'. Resolves once the session is saved. */
async function startSecondStep(req, user, { next = null, via = 'credentials' } = {}) {
  const code = String(randomInt(100000, 1000000));
  await users.setOtp(user.id, code, new Date(Date.now() + CODE_TTL_MS), { purpose: 'login' });
  try { await otpEmail.sendOtpEmail(user.email, user.name, code, 'login'); }
  catch (e) { console.error('[login] 2FA code email failed (continuing to /verify-email):', safeError(e)); }
  Object.assign(req.session, {
    pendingEmail: user.email,
    otpPurpose: 'login',
    twoFactorPasswordUserId: user.id,
    twoFactorCredentialVersion: user.credential_version,
    twoFactorApprovedAt: Date.now(),
    twoFactorVia: via,
    postLoginRedirect: next || null,
  });
  await new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
}

module.exports = { startSecondStep };
