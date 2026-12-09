'use strict';
// Shared secret check for internal cron endpoints (/internal/*). Callers send
// `Authorization: Bearer <secret>`: secrets in URLs leak into access logs,
// proxies and Referer headers. The old `?token=` query form is refused unless
// CRON_ALLOW_QUERY_TOKEN=true is set as a temporary escape hatch for a legacy
// scheduler; each such use logs a warning (path only, never the value).
// Comparison is timing-safe and length-independent (both sides hashed).
const crypto = require('crypto');

function checkCronSecret(req, envName, env = process.env, log = console) {
  const secret = (env[envName] || '').trim();
  if (!secret) return false;
  const auth = (typeof req.get === 'function' ? req.get('authorization') : '') || '';
  let provided = /^Bearer /i.test(auth) ? auth.slice(7).trim() : '';
  let viaQuery = false;
  if (!provided && (env.CRON_ALLOW_QUERY_TOKEN || '').trim().toLowerCase() === 'true') {
    provided = req.query && typeof req.query.token === 'string' ? req.query.token : '';
    viaQuery = !!provided;
  }
  if (!provided) return false;
  const digest = (v) => crypto.createHash('sha256').update(v).digest();
  const ok = crypto.timingSafeEqual(digest(provided), digest(secret));
  if (ok && viaQuery) {
    log.warn(`[cron] DEPRECATED: ${req.path} authenticated via ?token= query string. Switch the scheduler to "Authorization: Bearer <secret>".`);
  }
  return ok;
}

module.exports = { checkCronSecret };
