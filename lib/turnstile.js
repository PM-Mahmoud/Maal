'use strict';

// Cloudflare Turnstile (the invisible "are you human" check) on sign-up.
// Off unless both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set.
// The browser widget adds a `cf-turnstile-response` token to the form; the
// server checks it once with Cloudflare's siteverify API.
//
// A token Cloudflare rejects blocks the sign-up. If Cloudflare can't be
// reached (timeout, network error, 5xx) the sign-up goes ahead with a log
// line, so an outage at Cloudflare doesn't stop real people signing up; the
// app's own rate limits still apply.

const { safeError } = require('./safe-log');

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;

function turnstileConfig(env = process.env) {
  const siteKey = (env.TURNSTILE_SITE_KEY || '').trim();
  const secret = (env.TURNSTILE_SECRET_KEY || '').trim();
  return siteKey && secret ? { siteKey, secret } : null;
}

async function verifyTurnstile(token, ip, { env = process.env, fetchImpl = fetch } = {}) {
  const config = turnstileConfig(env);
  if (!config) return { ok: true, skipped: true };
  if (typeof token !== 'string' || !token || token.length > 2048) return { ok: false };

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
    return { ok: data && data.success === true };
  } catch (error) {
    console.warn('[turnstile] siteverify failed:', safeError(error));
    return { ok: true, unavailable: true };
  }
}

module.exports = { turnstileConfig, verifyTurnstile, SITEVERIFY_URL };
