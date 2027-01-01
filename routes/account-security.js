'use strict';
// routes/account-security.js — two-factor authentication management for the
// React Settings → Security page (/app/settings/security).
//
// Maal's 2FA is email-code based: users.two_factor_enabled makes sign-in email a
// 6-digit code (routes/auth.js, reusing the OTP columns). This router lets a
// signed-in user turn it on/off safely:
//   GET  /api/v1/security/2fa          → { enabled, method, email (masked), hasPassword, google }
//   POST /api/v1/security/2fa/start    → { purpose: 'enable'|'disable' } emails a code
//   POST /api/v1/security/2fa/confirm  → { code } verifies the code, then applies the purpose
//        (the iPhone app has no session to remember the purpose, so it sends { code, purpose })
//   POST /api/v1/security/2fa/disable  → { password } re-auth with password, then turns 2FA off
//   POST /api/v1/security/password/setup → emails a link to set a first password
//
// Safety: enabling ALWAYS requires proving the inbox works (a fresh code);
// disabling requires re-authentication (password, or an emailed code for
// accounts without one, e.g. Google sign-in). Code checks reuse the existing
// OTP brute-force lock (5 wrong codes → 15-minute lock) and the routes are
// IP rate-limited. Codes and emails are never logged.
//
// Mounted at /api in server.js BEFORE routes/api.js so the generic /v1/:table
// handler never sees these paths. Every DB call is keyed by req.session.userId.

const { safeError } = require('../lib/safe-log');
const express = require('express');
const crypto = require('crypto');
const { sendSecurityNotice } = require('../services/security-notice');

const CODE_TTL_MS = 10 * 60 * 1000;
// The purpose saved with a code asked for in the iPhone app, so that one emailed
// for logging in, or for the opposite change, is never enough.
const appPurpose = (purpose) => `app_${purpose}`;

function maskEmail(email) {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at < 1) return '';
  const local = s.slice(0, at);
  const shown = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${shown}${'•'.repeat(Math.max(1, Math.min(6, local.length - shown.length)))}${s.slice(at)}`;
}

// Accepts "123456", "123 456", "123-456"; returns the 6 digits or null.
function normaliseCode(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const digits = String(raw).replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

// Figma page 14 "Security code" email (services/auth-emails.js).
function codeEmail(code, purpose) {
  return require('../services/auth-emails').securityCodeEmail({ code, purpose: purpose === 'disable' ? 'disable' : 'enable' });
}

function createAccountSecurityRouter({
  users = require('../db/users'),
  bcrypt = require('bcryptjs'),
  sendEmail = (...a) => require('../services/email').sendEmail(...a),
  generateCode = () => crypto.randomInt(100000, 1000000).toString(),
  limiters = require('../lib/rate-limiters'),
  now = () => Date.now(),
  securityEvents = require('../lib/security-events'),
  securityEventsDb = require('../db/security-events'),
  sessions = { destroyUserSessions: (...a) => require('../db/sessions').destroyUserSessions(...a) },
  appSignIns = { removeAll: (...a) => require('../db/app-sign-in').removeAll(...a) },
  passwordRules = require('../lib/password-rules'),
  sendResetLink = (...a) => require('../services/reset-link').sendResetLink(...a),
  createNotification = (...a) => require('../db/extensibility').createNotification(...a),
} = {}) {
  const router = express.Router();

  function requireAuth(req, res, next) {
    if (!req.session || !req.session.userId) return res.status(401).json({ error: 'Not authenticated' });
    next();
  }

  function fail(res, where, e) {
    console.error(`[account-security] ${where} failed:`, safeError(e));
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }

  async function loadUser(req) {
    const user = await users.findUserById(req.session.userId);
    if (!user) return null;
    // findUserById omits password_hash; read it by the session user's own email.
    const full = await users.findUserByEmail(user.email);
    const hasPassword = !!(full && full.id === user.id && full.password_hash);
    return { user, hasPassword };
  }

  // Figma page 20: changing the password or two-step setting signs the member
  // out on their other devices. Best effort after the change is saved: a
  // failed sweep is logged, never reported as a failed change.
  async function signOutOthers(req, userId) {
    try { await sessions.destroyUserSessions(userId, req.sessionID || null); }
    catch (e) { console.error('[account-security] session sweep failed:', safeError(e)); }
    // iPhones too, including one that made the change.
    try { await appSignIns.removeAll(userId); }
    catch (e) { console.error('[account-security] iPhone sign-out failed:', safeError(e)); }
  }

  // Tell the member by email and in their inbox. Like the sweep above, a fault
  // here is logged and never reported as a failed change.
  async function announce(change, userId) {
    let user = null;
    try { user = await users.findUserById(userId); }
    catch (e) { console.error('[account-security] notice lookup failed:', safeError(e)); }
    await sendSecurityNotice(change, { userId, email: user && user.email }, { sendEmail, createNotification });
  }

  function lockedUntil(status) {
    if (!status || !status.otp_locked_until) return null;
    const t = new Date(status.otp_locked_until).getTime();
    return t > now() ? t : null;
  }

  router.get('/v1/security/2fa', requireAuth, async (req, res) => {
    try {
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      res.json({
        enabled: !!u.user.two_factor_enabled,
        method: 'email',
        email: maskEmail(u.user.email),
        hasPassword: u.hasPassword,
        google: u.user.provider === 'google',
        pending: req.session.twoFactorSetup ? req.session.twoFactorSetup.purpose : null,
      });
    } catch (e) { fail(res, 'status', e); }
  });

  router.post('/v1/security/2fa/start', limiters.otpLimiter, requireAuth, async (req, res) => {
    const purpose = req.body && req.body.purpose;
    if (purpose !== 'enable' && purpose !== 'disable') return res.status(400).json({ error: 'Unknown request.' });
    try {
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      const enabled = !!u.user.two_factor_enabled;
      if (purpose === 'enable' && enabled) return res.status(409).json({ error: 'Two-factor authentication is already on.' });
      if (purpose === 'disable' && !enabled) return res.status(409).json({ error: 'Two-factor authentication is already off.' });
      // The code is a second step, so there has to be a first one.
      if (purpose === 'enable' && !u.hasPassword && u.user.provider !== 'google') {
        return res.status(409).json({ error: 'Set a password first. The emailed code is a second step after it.', code: 'password_needed' });
      }
      // Password accounts turn 2FA off with their password (re-auth), not an inbox code.
      if (purpose === 'disable' && u.hasPassword) return res.status(400).json({ error: 'Confirm your password to turn this off.', code: 'password_required' });
      const lock = lockedUntil(await users.getOtpLockStatus(u.user.id));
      if (lock) return res.status(429).json({ error: 'Too many incorrect codes. Try again in 15 minutes.', code: 'locked' });

      const code = generateCode();
      await users.setOtp(u.user.id, code, new Date(now() + CODE_TTL_MS), { purpose: req.appSignIn ? appPurpose(purpose) : 'settings' });
      if (!req.appSignIn) {
        req.session.twoFactorSetup = { purpose, issuedAt: now() };
        await new Promise((ok, err) => req.session.save ? req.session.save((e) => (e ? err(e) : ok())) : ok());
      }
      const mail = codeEmail(code, purpose);
      Promise.resolve(sendEmail({ to: u.user.email, ...mail }))
        .catch((e) => console.error('[account-security] code email failed:', safeError(e)));
      res.json({ ok: true, sentTo: maskEmail(u.user.email), expiresInSeconds: CODE_TTL_MS / 1000 });
    } catch (e) { fail(res, 'start', e); }
  });

  router.post('/v1/security/2fa/confirm', limiters.authLimiter, requireAuth, async (req, res) => {
    // The app says which change it means; the code itself only works for that one.
    const setup = req.appSignIn ? { purpose: req.body && req.body.purpose, issuedAt: now() } : req.session.twoFactorSetup;
    if (!setup || (setup.purpose !== 'enable' && setup.purpose !== 'disable')) {
      return res.status(400).json({ error: 'Request a new code first.', code: 'no_pending' });
    }
    if (now() - Number(setup.issuedAt || 0) > CODE_TTL_MS) {
      delete req.session.twoFactorSetup;
      return res.status(400).json({ error: 'That code has expired. Request a new one.', code: 'expired' });
    }
    const code = normaliseCode(req.body && req.body.code);
    if (!code) return res.status(400).json({ error: 'Enter the 6-digit code from your email.', code: 'invalid_format' });
    try {
      const userId = req.session.userId;
      const enable = setup.purpose === 'enable';
      const outcome = await users.withSecurityAttempt(userId, async (_user, locked, tx) => {
        if (locked) return 'locked';
        if (!(await tx.consumeOtp(code, req.appSignIn ? { purpose: appPurpose(setup.purpose) } : undefined))) return 'wrong';
        if (!(await tx.setTwoFactor(enable))) return 'credentials_changed';
        return 'success';
      });
      if (outcome === 'missing') return res.status(401).json({ error: 'Not authenticated' });
      if (outcome === 'busy') return res.status(429).json({ error: 'Another change to your account is in progress. Try again in a moment.', code: 'busy' });
      if (outcome === 'credentials_changed') return res.status(409).json({ error: 'Your password was changed somewhere else. Sign in again with your new password.', code: 'credentials_changed' });
      if (outcome === 'wrong' || outcome === 'newly_locked') {
        securityEvents.record(req, 'two_factor_change_failed', { userId });
      }
      if (outcome === 'locked' || outcome === 'newly_locked') {
        return res.status(429).json({ error: 'Too many incorrect codes. Try again in 15 minutes.', code: 'locked' });
      }
      if (outcome === 'wrong') {
        return res.status(400).json({ error: 'That code isn’t right. Check your email and try again.', code: 'wrong_code' });
      }
      securityEvents.record(req, enable ? 'two_factor_enabled' : 'two_factor_disabled', { userId });
      delete req.session.twoFactorSetup;
      await signOutOthers(req, userId);
      await announce(enable ? 'two_factor_enabled' : 'two_factor_disabled', userId);
      res.json({ ok: true, enabled: enable });
    } catch (e) { fail(res, 'confirm', e); }
  });

  router.post('/v1/security/2fa/disable', limiters.authLimiter, requireAuth, async (req, res) => {
    const password = req.body && req.body.password;
    if (typeof password !== 'string' || !password) return res.status(400).json({ error: 'Enter your password.' });
    try {
      const userId = req.session.userId;
      const outcome = await users.withSecurityAttempt(userId, async (user, locked, tx) => {
        if (!user.two_factor_enabled) return 'already_off';
        if (!user.password_hash) return 'no_password';
        if (locked) return 'locked';
        if (!(await bcrypt.compare(password, user.password_hash))) return 'wrong';
        if (!(await tx.setTwoFactor(false))) return 'credentials_changed';
        return 'success';
      });
      if (outcome === 'missing') return res.status(401).json({ error: 'Not authenticated' });
      if (outcome === 'busy') return res.status(429).json({ error: 'Another change to your account is in progress. Try again in a moment.', code: 'busy' });
      if (outcome === 'credentials_changed') return res.status(409).json({ error: 'Your password was changed somewhere else. Sign in again with your new password.', code: 'credentials_changed' });
      if (outcome === 'already_off') return res.status(409).json({ error: 'Two-factor authentication is already off.' });
      if (outcome === 'no_password') return res.status(400).json({ error: 'Your account signs in without a password — we’ll email you a code instead.', code: 'code_required' });
      if (outcome === 'wrong' || outcome === 'newly_locked') {
        securityEvents.record(req, 'two_factor_change_failed', { userId });
      }
      if (outcome === 'locked' || outcome === 'newly_locked') {
        return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
      }
      if (outcome === 'wrong') {
        return res.status(400).json({ error: 'That password isn’t right.', code: 'wrong_password' });
      }
      securityEvents.record(req, 'two_factor_disabled', { userId });
      delete req.session.twoFactorSetup;
      await signOutOthers(req, userId);
      await announce('two_factor_disabled', userId);
      res.json({ ok: true, enabled: false });
    } catch (e) { fail(res, 'disable', e); }
  });

  // Settings → Security → Change password (Figma page 20). Re-auth with the
  // current password; the new one follows the sign-up rules. Wrong current
  // passwords count towards the same 5-try lock as code checks.
  router.post('/v1/security/password', limiters.authLimiter, requireAuth, async (req, res) => {
    const b = req.body || {};
    const current = typeof b.current === 'string' ? b.current : '';
    const next = typeof b.password === 'string' ? b.password : '';
    const confirm = typeof b.confirm === 'string' ? b.confirm : '';
    if (!current) return res.status(400).json({ error: 'Enter your current password.', fields: { current: 'Enter your current password.' } });
    const weak = passwordRules.passwordStrengthError(next);
    if (weak) return res.status(400).json({ error: weak, fields: { password: weak } });
    if (next !== confirm) {
      const msg = 'Those passwords don’t match.';
      return res.status(400).json({ error: msg, fields: { confirm: msg } });
    }
    try {
      const userId = req.session.userId;
      let newVersion = null;
      const outcome = await users.withSecurityAttempt(userId, async (user, locked, tx) => {
        if (!user.password_hash) return 'no_password';
        if (locked) return 'locked';
        if (!(await bcrypt.compare(current, user.password_hash))) return 'wrong';
        if (await bcrypt.compare(next, user.password_hash)) return 'same_password';
        newVersion = await tx.setPasswordHash(await bcrypt.hash(next, 12));
        // A reset finished since the check above: it wins, nothing was written.
        if (newVersion == null) return 'credentials_changed';
        return 'success';
      });
      if (outcome === 'missing') return res.status(401).json({ error: 'Not authenticated' });
      if (outcome === 'busy') return res.status(429).json({ error: 'Another change to your account is in progress. Try again in a moment.', code: 'busy' });
      if (outcome === 'no_password') return res.status(400).json({ error: 'Your account doesn’t have a password yet.', code: 'no_password' });
      if (outcome === 'wrong' || outcome === 'newly_locked') {
        securityEvents.record(req, 'password_change_failed', { userId });
      }
      if (outcome === 'locked' || outcome === 'newly_locked') {
        return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
      }
      if (outcome === 'wrong') {
        const msg = 'That password isn’t right.';
        return res.status(400).json({ error: msg, fields: { current: msg }, code: 'wrong_password' });
      }
      if (outcome === 'same_password') {
        const msg = 'Choose a password you haven’t used here before.';
        return res.status(400).json({ error: msg, fields: { password: msg } });
      }
      if (outcome === 'credentials_changed') {
        return res.status(409).json({ error: 'Your password was changed somewhere else. Sign in again with your new password.', code: 'credentials_changed' });
      }
      // Keep this browser signed in; every older session is now stale.
      req.session.credentialVersion = newVersion;
      securityEvents.record(req, 'password_changed', { userId });
      await signOutOthers(req, userId);
      await announce('password_changed', userId);
      res.json({ ok: true });
    } catch (e) { fail(res, 'password', e); }
  });

  // For members who only ever used emailed codes: email the link that sets a
  // password. It is the "Forgot your password?" link, so it proves the inbox.
  router.post('/v1/security/password/setup', limiters.otpLimiter, requireAuth, async (req, res) => {
    try {
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      if (u.hasPassword) return res.status(409).json({ error: 'Your account already has a password.' });
      await sendResetLink(u.user.email);
      res.json({ ok: true, sentTo: maskEmail(u.user.email) });
    } catch (e) { fail(res, 'password setup', e); }
  });

  // The member's own recent security events (HEL-284).
  router.get('/v1/security/events', requireAuth, async (req, res) => {
    try {
      const rows = await securityEventsDb.listForUser(req.session.userId, 50);
      res.json({ events: rows.map(securityEvents.present), retentionDays: securityEventsDb.RETENTION_DAYS });
    } catch (e) { fail(res, 'events', e); }
  });

  return router;
}

module.exports = createAccountSecurityRouter();
module.exports.createAccountSecurityRouter = createAccountSecurityRouter;
module.exports.maskEmail = maskEmail;
module.exports.normaliseCode = normaliseCode;
module.exports.CODE_TTL_MS = CODE_TTL_MS;
