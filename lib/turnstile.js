'use strict';

// Cloudflare Turnstile (the invisible "are you human" check) on sign-up.
// Off unless both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set.
// The browser widget adds a `cf-turnstile-response` token to the form; the
// server checks it once with Cloudflare's siteverify API.
//
// A token Cloudflare rejects blocks the sign-up. An empty token still goes to
// Cloudflare: if Cloudflare is down (so the widget never loaded) the sign-up
// goes ahead; if it is up, Cloudflare rejects the missing token. Timeouts,
// network errors and 5xx also let the sign-up through with a log line, and so
// does a wrong secret key (logged loudly), so a Cloudflare outage or a config
// slip never locks real people out. The app's own rate limits still apply.

const { safeError } = require('./safe-log');

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;
const CONFIG_ERRORS = new Set(['missing-input-secret', 'invalid-input-secret']);

function turnstileConfig(env = process.env) {
  const siteKey = (env.TURNSTILE_SITE_KEY || '').trim();
  const secret = (env.TURNSTILE_SECRET_KEY || '').trim();
  return siteKey && secret ? { siteKey, secret } : null;
}

async function verifyTurnstile(token, ip, { env = process.env, fetchImpl = fetch } = {}) {
  const config = turnstileConfig(env);
  if (!config) return { ok: true, skipped: true };
  if (typeof token !== 'string' || token.length > 2048) return { ok: false };

  const form = new URLSearchParams({ secret: config.secret, response: token });
  if (ip) form.set('remoteip', ip);
  try {
    const res = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status >= 500) {
      console.warn('[turnstile] siteverify unavailable, status', res.status);
      return { ok: true, unavailable: true };
    }
    const data = await res.json();
    if (data && data.success === true) return { ok: true };
    const codes = Array.isArray(data && data['error-codes']) ? data['error-codes'] : [];
    if (codes.some(c => CONFIG_ERRORS.has(c))) {
      console.error('[turnstile] secret key rejected by Cloudflare, check TURNSTILE_SECRET_KEY:', codes.join(','));
      return { ok: true, misconfigured: true };
    }
    console.warn('[turnstile] check failed:', codes.join(',') || 'no error code');
    return { ok: false };
  } catch (error) {
    console.warn('[turnstile] siteverify failed:', safeError(error));
    return { ok: true, unavailable: true };
  }
}

module.exports = { turnstileConfig, verifyTurnstile, SITEVERIFY_URL };
