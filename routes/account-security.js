'use strict';
// routes/account-security.js — two-factor authentication management for the
// React Settings → Security page (/app/settings/security).
//
// Maal's 2FA is email-code based: users.two_factor_enabled makes sign-in email a
// 6-digit code (routes/auth.js, reusing the OTP columns). This router lets a
// signed-in user turn it on/off safely:
//   GET  /api/v1/security/2fa          → { enabled, method, email (masked), hasPassword }
//   POST /api/v1/security/2fa/start    → { purpose: 'enable'|'disable' } emails a code
//   POST /api/v1/security/2fa/confirm  → { code } verifies the code, then applies the purpose
//   POST /api/v1/security/2fa/disable  → { password } re-auth with password, then turns 2FA off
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

const CODE_TTL_MS = 10 * 60 * 1000;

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
  passwordRules = require('../lib/password-rules'),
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
    return {
      user, hasPassword, passwordHash: hasPassword ? full.password_hash : null,
      credentialVersion: full && full.id === user.id ? Number(full.credential_version) || 0 : 0,
    };
  }

  // Figma page 20: changing the password or two-step setting signs the member
  // out on their other devices. Best effort after the change is saved: a
  // failed sweep is logged, never reported as a failed change.
  async function signOutOthers(req, userId) {
    try { await sessions.destroyUserSessions(userId, req.sessionID || null); }
    catch (e) { console.error('[account-security] session sweep failed:', safeError(e)); }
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
      // Password accounts turn 2FA off with their password (re-auth), not an inbox code.
      if (purpose === 'disable' && u.hasPassword) return res.status(400).json({ error: 'Confirm your password to turn this off.', code: 'password_required' });
      const lock = lockedUntil(await users.getOtpLockStatus(u.user.id));
      if (lock) return res.status(429).json({ error: 'Too many incorrect codes. Try again in 15 minutes.', code: 'locked' });

      const code = generateCode();
      await users.setOtp(u.user.id, code, new Date(now() + CODE_TTL_MS), { purpose: 'settings' });
      req.session.twoFactorSetup = { purpose, issuedAt: now() };
      await new Promise((ok, err) => req.session.save ? req.session.save((e) => (e ? err(e) : ok())) : ok());
      const mail = codeEmail(code, purpose);
      Promise.resolve(sendEmail({ to: u.user.email, ...mail }))
        .catch((e) => console.error('[account-security] code email failed:', safeError(e)));
      res.json({ ok: true, sentTo: maskEmail(u.user.email), expiresInSeconds: CODE_TTL_MS / 1000 });
    } catch (e) { fail(res, 'start', e); }
  });

  router.post('/v1/security/2fa/confirm', limiters.authLimiter, requireAuth, async (req, res) => {
    const setup = req.session.twoFactorSetup;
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
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      if (lockedUntil(await users.getOtpLockStatus(u.user.id))) {
        return res.status(429).json({ error: 'Too many incorrect codes. Try again in 15 minutes.', code: 'locked' });
      }
      // HEL-291: atomic, single-use and scoped to this signed-in account.
      const match = await users.consumeOtp(u.user.email, code, { scopeUserId: u.user.id });
      if (!match || !match.user || match.user.id !== u.user.id) {
        const st = await users.incrementOtpAttempts(u.user.id);
        securityEvents.record(req, 'two_factor_change_failed', { userId: u.user.id });
        if (lockedUntil(st)) return res.status(429).json({ error: 'Too many incorrect codes. Try again in 15 minutes.', code: 'locked' });
        return res.status(400).json({ error: 'That code isn’t right. Check your email and try again.', code: 'wrong_code' });
      }
      await users.resetOtpAttempts(u.user.id);
      const enable = setup.purpose === 'enable';
      await users.setTwoFactor(u.user.id, enable);
      securityEvents.record(req, enable ? 'two_factor_enabled' : 'two_factor_disabled', { userId: u.user.id });
      delete req.session.twoFactorSetup;
      await signOutOthers(req, u.user.id);
      res.json({ ok: true, enabled: enable });
    } catch (e) { fail(res, 'confirm', e); }
  });

  router.post('/v1/security/2fa/disable', limiters.authLimiter, requireAuth, async (req, res) => {
    const password = req.body && req.body.password;
    if (typeof password !== 'string' || !password) return res.status(400).json({ error: 'Enter your password.' });
    try {
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      if (!u.user.two_factor_enabled) return res.status(409).json({ error: 'Two-factor authentication is already off.' });
      if (!u.hasPassword) return res.status(400).json({ error: 'Your account signs in without a password — we’ll email you a code instead.', code: 'code_required' });
      if (lockedUntil(await users.getOtpLockStatus(u.user.id))) {
        return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
      }
      const ok = await bcrypt.compare(password, u.passwordHash);
      if (!ok) {
        const st = await users.incrementOtpAttempts(u.user.id);
        securityEvents.record(req, 'two_factor_change_failed', { userId: u.user.id });
        if (lockedUntil(st)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
        return res.status(400).json({ error: 'That password isn’t right.', code: 'wrong_password' });
      }
      await users.resetOtpAttempts(u.user.id);
      await users.setTwoFactor(u.user.id, false);
      securityEvents.record(req, 'two_factor_disabled', { userId: u.user.id });
      delete req.session.twoFactorSetup;
      await signOutOthers(req, u.user.id);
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
      const u = await loadUser(req);
      if (!u) return res.status(401).json({ error: 'Not authenticated' });
      if (!u.hasPassword) return res.status(400).json({ error: 'You sign in with Google, so there’s no HelloMaal password to change.', code: 'no_password' });
      if (lockedUntil(await users.getOtpLockStatus(u.user.id))) {
        return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
      }
      const ok = await bcrypt.compare(current, u.passwordHash);
      if (!ok) {
        const st = await users.incrementOtpAttempts(u.user.id);
        securityEvents.record(req, 'password_change_failed', { userId: u.user.id });
        if (lockedUntil(st)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.', code: 'locked' });
        const msg = 'That password isn’t right.';
        return res.status(400).json({ error: msg, fields: { current: msg }, code: 'wrong_password' });
      }
      if (await bcrypt.compare(next, u.passwordHash)) {
        const msg = 'Choose a password you haven’t used here before.';
        return res.status(400).json({ error: msg, fields: { password: msg } });
      }
      await users.resetOtpAttempts(u.user.id);
      const hash = await bcrypt.hash(next, 12);
      // Only lands if no reset or other change happened since the password
      // check above (the version read with the hash).
      const version = await users.setPasswordHash(u.user.id, hash, { expectedVersion: u.credentialVersion });
      if (version == null) {
        return res.status(409).json({ error: 'Your password was changed somewhere else. Sign in again with your new password.', code: 'credentials_changed' });
      }
      // Keep this browser signed in; every older session is now stale.
      req.session.credentialVersion = version;
      securityEvents.record(req, 'password_changed', { userId: u.user.id });
      await signOutOthers(req, u.user.id);
      res.json({ ok: true });
    } catch (e) { fail(res, 'password', e); }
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
