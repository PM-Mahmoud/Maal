'use strict';
// lib/cf-access.js — checks the token Cloudflare Access adds to every request it
// lets through (the Cf-Access-Jwt-Assertion header), so /admin trusts a request
// only when Access signed it in. Cloudflare's guidance: validate this token at
// the origin rather than relying on the edge policy alone.
//
// CF_ACCESS_TEAM_DOMAIN  e.g. hellomaal.cloudflareaccess.com
// CF_ACCESS_AUD          the Access application's Audience (AUD) tag
// ADMIN_EMAILS           comma-separated allow-list of signed-in emails. lib/admin-gate.js
//                        keeps /admin closed without it
//
// Signing keys come from https://<team>/cdn-cgi/access/certs, cached for ten
// minutes, and refetched early (at most once a minute) when a token names a key
// we have not seen (Cloudflare rotates them).

const crypto = require('node:crypto');

const KEY_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;
const REFETCH_MIN_MS = 60 * 1000;
// Keys older than this (no successful fetch since) are no longer trusted.
const KEY_MAX_AGE_MS = 60 * 60 * 1000;

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

function readConfig(env = process.env) {
  const teamDomain = String(env.CF_ACCESS_TEAM_DOMAIN || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const aud = String(env.CF_ACCESS_AUD || '').trim();
  const emails = new Set(String(env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (!teamDomain || !aud) return null;
  return { teamDomain, aud, emails };
}

function createAccessVerifier(config, { fetchImpl = fetch, now = () => Date.now(), onRefused = () => {} } = {}) {
  // Fixed words only: never the token, an email or a setting's value.
  const refuse = (reason) => { onRefused(reason); return null; };
  let keys = new Map();
  let fetchedAt = 0;
  let loadedAt = 0;
  let inFlight = null;

  // One fetch at a time, shared by concurrent requests. A failed fetch keeps
  // the keys we already have.
  function loadKeys() {
    if (!inFlight) {
      inFlight = (async () => {
        try {
          const res = await fetchImpl(`https://${config.teamDomain}/cdn-cgi/access/certs`);
          if (!res.ok) throw new Error(`Access certs HTTP ${res.status}`);
          const body = await res.json();
          const next = new Map();
          for (const jwk of body.keys || []) {
            if (jwk.kid && jwk.kty === 'RSA') next.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
          }
          keys = next;
          loadedAt = now();
        } finally {
          fetchedAt = now();
          inFlight = null;
        }
      })();
    }
    return inFlight;
  }

  async function keyFor(kid) {
    // Refresh on the normal schedule, and early only when an unknown key id
    // shows up and the last fetch is over a minute old, so tokens with made-up
    // key ids cannot make us fetch on every request.
    const age = now() - fetchedAt;
    if (age > KEY_TTL_MS || (!keys.has(kid) && age > REFETCH_MIN_MS)) {
      try { await loadKeys(); } catch (_err) { /* keep the keys we have */ }
    }
    if (now() - loadedAt > KEY_MAX_AGE_MS) return null;
    return keys.get(kid) || null;
  }

  // Resolves to the signed-in email, or null for anything not fully valid.
  return async function verify(token) {
    try {
      if (!token) return refuse('no Access token arrived');
      const parts = String(token).split('.');
      if (parts.length !== 3) return refuse('the token is malformed');
      const header = b64urlJson(parts[0]);
      if (header.alg !== 'RS256' || !header.kid) return refuse('the token is malformed');
      const key = await keyFor(header.kid);
      if (!key) return refuse('no Access signing key matches, or the keys could not be fetched');
      const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
      if (!ok) return refuse('the signature is wrong');
      const claims = b64urlJson(parts[1]);
      const nowS = Math.floor(now() / 1000);
      const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (!auds.includes(config.aud)) return refuse('the token is for another application (CF_ACCESS_AUD)');
      if (claims.iss !== `https://${config.teamDomain}`) return refuse('the token is from another team (CF_ACCESS_TEAM_DOMAIN)');
      if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < nowS) return refuse('the token has expired');
      if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_S > nowS) return refuse('the token is not valid yet');
      const email = String(claims.email || '').toLowerCase();
      if (!email) return refuse('the token has no email');
      if (config.emails.size && !config.emails.has(email)) return refuse('the email is not in ADMIN_EMAILS');
      return email;
    } catch (_err) {
      return refuse('the token is malformed');
    }
  };
}

module.exports = { readConfig, createAccessVerifier };
