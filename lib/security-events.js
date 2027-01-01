'use strict';
// Security event log (HEL-284): what to record and how, in one place.
//
// record() never throws and is never awaited by a request: a logging fault
// must not block a sign-in. It stores no secret, no email and no raw IP.
const { clientIP } = require('./origin-lock');
const { hashIp } = require('./otp-lockout');
const { safeError } = require('./safe-log');

const EVENT_TYPES = new Set([
  'sign_in', 'sign_in_failed', 'sign_out',
  'password_reset', 'password_changed', 'password_change_failed', 'two_factor_enabled', 'two_factor_disabled', 'two_factor_change_failed',
  'data_export', 'data_reset', 'bank_connection_added', 'bank_connection_removed',
  'share_account_added', 'share_account_removed',
  'admin_sign_in', 'admin_sign_in_failed', 'admin_sign_out',
  'admin_members_viewed', 'admin_feedback_viewed', 'admin_security_viewed', 'admin_waitlist_viewed', 'admin_waitlist_exported', 'admin_waitlist_invited', 'admin_waitlist_email_tested', 'admin_waitlist_emailed',
]);
const FAILURES = new Set(['sign_in_failed', 'two_factor_change_failed', 'password_change_failed', 'admin_sign_in_failed']);
const METHODS = new Set(['password', 'email_code', 'two_factor', 'google', 'iphone_app', 'api', 'financial', 'tax', 'full']);

// "203.0.113.x" or the first three groups of an IPv6 address: enough for a
// member to recognise their own network, not enough to single out a device.
function coarseNetwork(ip) {
  const value = String(ip || '').replace(/^::ffff:/i, '');
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.x`;
  if (value.includes(':')) {
    const groups = value.split(':').filter(Boolean).slice(0, 3);
    return groups.length ? `${groups.join(':')}::` : null;
  }
  return null;
}

// "Chrome on macOS". The raw user-agent string is not kept.
function deviceLabel(userAgent) {
  const ua = String(userAgent || '');
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : null;
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
    : /Linux/.test(ua) ? 'Linux'
    : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || 'Other';
}

function buildEvent(req, type, { userId = null, email = null, method = null, actor = null } = {}) {
  if (!EVENT_TYPES.has(type)) throw new Error(`Unknown security event type: ${type}`);
  const ip = req ? clientIP(req) : null;
  return {
    userId: userId == null ? null : userId,
    email: userId == null && typeof email === 'string' && email.trim() ? email.trim() : null,
    type,
    // Staff email, on admin events only.
    actor: type.startsWith('admin_') && actor ? String(actor) : null,
    outcome: FAILURES.has(type) ? 'failure' : 'success',
    method: METHODS.has(method) ? method : null,
    ipHash: ip ? hashIp(ip) : null,
    network: coarseNetwork(ip),
    device: deviceLabel(req && req.get ? req.get('user-agent') : req?.headers?.['user-agent']),
  };
}

function record(req, type, details = {}, { db = require('../db/security-events') } = {}) {
  let event;
  try { event = buildEvent(req, type, details); } catch (e) {
    console.error('[security-events] not recorded:', safeError(e));
    return Promise.resolve(false);
  }
  const isAdmin = type.startsWith('admin_');
  if (!isAdmin && event.userId == null && !event.email) return Promise.resolve(false);
  return Promise.resolve()
    .then(() => db.insertEvent(event))
    .then(() => {
      // Retention rides on sign-ins, so no scheduled job is needed.
      if (type === 'sign_in' && event.userId != null) return db.purgeExpiredForUser(event.userId);
      if (type === 'admin_sign_in') return db.purgeExpiredAdminEvents();
      return null;
    })
    .then(() => true)
    .catch((e) => { console.error('[security-events] write failed:', safeError(e)); return false; });
}

// Route middleware: record once the response has gone out successfully.
function recordOnSuccess(type, details = {}) {
  return (req, res, next) => {
    const userId = req.session && req.session.userId;
    res.once('finish', () => {
      if (userId && res.statusCode < 400) record(req, type, { ...details, userId });
    });
    next();
  };
}

// Plain-language rows for the member's own activity list.
const LABELS = {
  sign_in: 'Signed in', sign_in_failed: 'Sign-in attempt failed', sign_out: 'Signed out',
  password_reset: 'Password reset', password_changed: 'Password changed', password_change_failed: 'Password change failed',
  two_factor_enabled: 'Two-step sign-in turned on',
  two_factor_disabled: 'Two-step sign-in turned off', two_factor_change_failed: 'Two-step sign-in change failed',
  data_export: 'Data exported', data_reset: 'All data reset', bank_connection_added: 'Bank connection added',
  bank_connection_removed: 'Bank connection removed',
  share_account_added: 'Share account connected', share_account_removed: 'Share accounts disconnected',
};
const METHOD_LABELS = {
  password: 'password', email_code: 'email code', two_factor: 'password and email code', google: 'Google', iphone_app: 'iPhone app',
  api: 'password', financial: 'financial export', tax: 'tax export', full: 'full data export',
};

function present(row) {
  return {
    id: String(row.id),
    type: row.event_type,
    label: LABELS[row.event_type] || 'Account activity',
    detail: METHOD_LABELS[row.method] || null,
    outcome: row.outcome,
    network: row.network || null,
    device: row.device || null,
    at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

module.exports = { EVENT_TYPES, record, recordOnSuccess, buildEvent, coarseNetwork, deviceLabel, present };
