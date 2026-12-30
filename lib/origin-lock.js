'use strict';

const { createHash, timingSafeEqual } = require('node:crypto');
const { isIP } = require('node:net');

const ORIGIN_HEADER = 'X-Maal-Origin-Secret';
// Cloudflare sets this to the hostname the visitor used (a Transform Rule with
// the value http.host). Behind Cloudflare, DigitalOcean receives its own
// *.ondigitalocean.app Host header, so this is how the app knows whether a
// request came in on app.hellomaal.com or hellomaal.com. Trusted only when the
// origin secret checks out.
const HOST_HEADER = 'X-Maal-Host';
// A second Cloudflare (DigitalOcean's own edge) may replace CF-Connecting-IP with
// our Cloudflare's address. VISITOR_IP_HEADER names a header our Transform Rule
// sets to the visitor's address (ip.src) instead. Set the variable only after the
// rule sets that header, or visitors could send their own.
const verifiedIP = Symbol('verified Cloudflare client IP');
const verifiedHost = Symbol('verified visitor host');
const HOSTNAME = /^[a-z0-9.-]{1,253}(:\d{1,5})?$/i;

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function createOriginLock(secret = process.env.ORIGIN_SECRET, ipHeader = process.env.VISITOR_IP_HEADER) {
  const expected = secret?.trim() ? digest(secret) : null;

  const addressHeader = ipHeader?.trim() || 'CF-Connecting-IP';

  return function originLock(req, res, next) {
    if (!expected) return next();
    const header = req.get(ORIGIN_HEADER);
    if (!header || !timingSafeEqual(expected, digest(header))) {
      // The platform's own probe has no secret. A visitor's /health through
      // Cloudflare does, so the host split can still hide it.
      if (req.path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) return next();
      return res.status(403).json({ error: 'Forbidden' });
    }

    const ip = req.get(addressHeader);
    if (isIP(ip)) req[verifiedIP] = ip;
    const host = req.get(HOST_HEADER);
    if (host && HOSTNAME.test(host)) req[verifiedHost] = host.toLowerCase();
    return next();
  };
}

/**
 * Express 'trust proxy' value. In production exactly one proxy (Render or
 * DigitalOcean) sits in front and appends the address it saw, so only the last
 * X-Forwarded-For entry is believed. Anywhere else clients connect directly:
 * believing the header would let each request pick its own address, and with it
 * a fresh rate limit.
 */
function trustProxySetting(env = process.env) {
  return env.NODE_ENV === 'production' ? 1 : false;
}

/** The visitor's address. Use this, never the X-Forwarded-For header itself. */
function clientIP(req) {
  return req[verifiedIP] || req.ip;
}

/** The hostname the visitor used: Cloudflare's verified value, else Host. */
function visitorHost(req) {
  return req[verifiedHost] || req.get('host') || '';
}

module.exports = { ORIGIN_HEADER, HOST_HEADER, createOriginLock, trustProxySetting, clientIP, visitorHost };
