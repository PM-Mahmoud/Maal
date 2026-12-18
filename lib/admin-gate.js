'use strict';
// lib/admin-gate.js — keeps /admin off the public site.
//
// ADMIN_HOST          only serve /admin on this host (e.g. admin.hellomaal.com).
//                     Every other host answers 404, as if /admin did not exist.
// ADMIN_ALLOWED_IPS   comma-separated client IPs allowed to reach /admin. Any
//                     other IP gets 404. Uses the Cloudflare-verified client IP
//                     when origin lock is on (lib/origin-lock.js clientIP).
//
// Unset variables leave that check off, so the app behaves as before until the
// host and DNS exist. The admin password check in routes/admin.js still runs
// after this gate.

const { clientIP, visitorHost } = require('./origin-lock');

// Express matches routes without regard to case, so /ADMIN reaches the admin
// router too: compare in lower case.
function isAdminPath(path) {
  const p = String(path || '').toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}

function parseList(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

function createAdminGate(env = process.env) {
  const host = (env.ADMIN_HOST || '').trim().toLowerCase();
  const allowedIps = new Set(parseList(env.ADMIN_ALLOWED_IPS));

  return function adminGate(req, res, next) {
    if (!isAdminPath(req.path)) return next();
    if (host && visitorHost(req).toLowerCase().replace(/:\d+$/, '') !== host) return res.status(404).send('Not found');
    if (allowedIps.size && !allowedIps.has(clientIP(req))) return res.status(404).send('Not found');
    return next();
  };
}

module.exports = { createAdminGate, isAdminPath };
