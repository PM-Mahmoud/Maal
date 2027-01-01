'use strict';
// lib/admin-gate.js — keeps /admin off the public site.
//
// ADMIN_HOST          only serve /admin on this host (e.g. admin.hellomaal.com).
//                     Every other host answers 404, as if /admin did not exist.
// ADMIN_ALLOWED_IPS   comma-separated client IPs allowed to reach /admin. Any
//                     other IP gets 404. Uses the Cloudflare-verified client IP
//                     when origin lock is on (lib/origin-lock.js clientIP).
//
// CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD (+ ADMIN_EMAILS)
//                     require a valid Cloudflare Access token on /admin
//                     (lib/cf-access.js). Without one, 404.
//
// In production all three Access variables are required: if any is missing,
// /admin is closed (404) rather than falling back to the password alone. The
// same goes anywhere only some of them are set. With none set outside
// production, the Access check is off for local work. The admin password in
// routes/admin.js still runs after this gate, so without ADMIN_PASSWORD /admin
// is closed everywhere.
//
// A refused request gets the site's own 404 page (`notFound`), so the answer
// says nothing about the admin area or how it is set up. The log says why.

const { clientIP, visitorHost } = require('./origin-lock');
const cfAccess = require('./cf-access');

const ACCESS_TOKEN_HEADER = 'X-Maal-Access-Jwt'; // set by infra/cloudflare/digitalocean-worker.mjs

// Express matches routes without regard to case, so /ADMIN reaches the admin
// router too: compare in lower case.
function isAdminPath(path) {
  const p = String(path || '').toLowerCase();
  return p === '/admin' || p.startsWith('/admin/');
}

function parseList(value) {
  return String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
}

const plainNotFound = (_req, res) => res.status(404).send('Not found');

function createAdminGate(env = process.env, { fetchImpl, now, notFound = plainNotFound } = {}) {
  const accessConfig = cfAccess.readConfig(env);
  const verifyAccess = accessConfig ? cfAccess.createAccessVerifier(accessConfig, { fetchImpl, now }) : null;
  const wantsAccess = env.NODE_ENV === 'production'
    || ['CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'ADMIN_EMAILS'].some((k) => String(env[k] || '').trim());
  const noAccess = wantsAccess && !(accessConfig && accessConfig.emails.size);
  const noPassword = !env.ADMIN_PASSWORD;
  const closed = noAccess || noPassword;
  if (noAccess) console.warn('[admin-gate] /admin is closed: set CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD and ADMIN_EMAILS.');
  if (noPassword) console.warn('[admin-gate] /admin is closed: set ADMIN_PASSWORD.');
  const host = (env.ADMIN_HOST || '').trim().toLowerCase();
  const allowedIps = new Set(parseList(env.ADMIN_ALLOWED_IPS));

  return function adminGate(req, res, next) {
    if (!isAdminPath(req.path)) return next();
    if (closed) return notFound(req, res);
    if (host && visitorHost(req).toLowerCase().replace(/:\d+$/, '') !== host) return notFound(req, res);
    if (allowedIps.size && !allowedIps.has(clientIP(req))) return notFound(req, res);
    if (!verifyAccess) return next();
    // Behind DigitalOcean our Worker also sends the token under our own name, since
    // DigitalOcean's Cloudflare may not pass on Cf-Access-* headers. Either way the
    // signature is checked, so the header a token came in adds no trust.
    const token = req.get(ACCESS_TOKEN_HEADER) || req.get('cf-access-jwt-assertion');
    return verifyAccess(token).then((email) => {
      if (!email) {
        console.warn(`[admin-gate] /admin refused: ${token ? 'the Access token failed its check' : 'no Access token arrived'}.`);
        return notFound(req, res);
      }
      req.adminAccessEmail = email;
      return next();
    }, next);
  };
}

module.exports = { createAdminGate, isAdminPath };
