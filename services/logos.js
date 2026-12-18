'use strict';
// services/logos.js: HEL-195 (server half). Fetches brand logos from logo.dev
// on Maal's server and keeps ONE shared copy per logo key, so members'
// browsers never call logo.dev and never reveal what someone holds or where
// they shop. Decided by Mahmoud on 18 Dec 2026.
//
// Usage rule: one logo.dev call per unique logo across all members, never per
// member or page view.
// - A found logo is stored once (logo_cache) and refreshed at most every 30 days.
// - "No logo" (404) is cached for 30 days too, so misses are not re-asked.
// - Concurrent requests for the same key share one in-flight fetch.
// - A daily cap (LOGO_DEV_DAILY_CAP, default 1000) bounds the calls; the count
//   per UTC day is stored in logo_api_usage and logged every 50 calls.
// - On 401/403/429 the service pauses logo.dev calls for an hour.
//
// Key: logo.dev's image CDN only accepts the PUBLISHABLE key (pk_), sent as
// ?token=. It is read from LOGO_DEV_PUBLISHABLE_KEY and stays on the server.
// No key = no calls: every lookup answers "no logo", and the screen shows its
// category icon. Never logs the key, the requested value or member data.

const { upstreamPath } = require('../lib/logo-keys');
const { safeError } = require('../lib/safe-log');

const DAY_MS = 24 * 3600 * 1000;
const REFRESH_MS = 30 * DAY_MS;
const MISSING_MS = 30 * DAY_MS;
const PENDING_MS = DAY_MS; // logo.dev answered 202 (still generating): retry tomorrow
const PAUSE_MS = 3600 * 1000;
const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 8000;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const BASE = 'https://img.logo.dev';

function envToken() { return (process.env.LOGO_DEV_PUBLISHABLE_KEY || '').trim(); }
function envCap() {
  const n = Number.parseInt(process.env.LOGO_DEV_DAILY_CAP || '', 10);
  return Number.isFinite(n) && n >= 0 ? n : 1000;
}

/**
 * createLogoService({ store, fetchImpl, token, dailyCap, now, log })
 *   store: { getLogo(key), saveLogo(key, row), reserveCall(cap) } (db/logo-cache.js)
 * Returns { getLogo(key) → { contentType, image } | null, hasKey() }.
 */
function createLogoService(options = {}) {
  const store = options.store || require('../db/logo-cache');
  const fetchImpl = options.fetchImpl || ((...args) => fetch(...args));
  const token = options.token !== undefined ? () => options.token : envToken;
  const dailyCap = options.dailyCap !== undefined ? () => options.dailyCap : envCap;
  const now = options.now || (() => Date.now());
  const log = options.log || console;
  const inFlight = new Map();
  let pausedUntil = 0;

  function fresh(row) {
    const age = now() - new Date(row.fetched_at).getTime();
    if (row.status === 'found') return age < REFRESH_MS;
    return age < (row.content_type === 'pending' ? PENDING_MS : MISSING_MS);
  }

  // One logo.dev call. Returns { status: 'found', contentType, image },
  // { status: 'missing' }, { status: 'pending' } or null (error / not called).
  async function callUpstream(key, path) {
    const cap = dailyCap();
    if (cap <= 0) return null;
    const calls = await store.reserveCall(cap);
    if (calls === null) return null; // today's cap reached
    if (calls % 50 === 0) log.info(`[logos] logo.dev calls today (UTC): ${calls}`);

    const url = `${BASE}${path}?token=${encodeURIComponent(token())}&size=128&format=png&fallback=404`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal, headers: { Accept: 'image/png,image/*' } });
      if (res.status === 404) return { status: 'missing' };
      if (res.status === 202) return { status: 'pending' };
      if (res.status === 401 || res.status === 403 || res.status === 429) {
        pausedUntil = now() + PAUSE_MS;
        log.error(`[logos] logo.dev answered ${res.status}; pausing calls for an hour`);
        return null;
      }
      if (res.status !== 200) {
        log.error(`[logos] logo.dev answered ${res.status}`);
        return null;
      }
      const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_TYPES.has(contentType)) return null;
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MAX_BYTES) return null;
      const image = Buffer.from(await res.arrayBuffer());
      if (!image.length || image.length > MAX_BYTES) return null;
      return { status: 'found', contentType, image };
    } catch (error) {
      log.error('[logos] logo.dev fetch failed:', safeError(error));
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function load(key, path) {
    const cached = await store.getLogo(key);
    if (cached && fresh(cached)) {
      return cached.status === 'found' ? { contentType: cached.content_type, image: cached.image } : null;
    }
    const stale = cached && cached.status === 'found' ? { contentType: cached.content_type, image: cached.image } : null;
    if (!token() || now() < pausedUntil) return stale;

    const result = await callUpstream(key, path);
    if (!result) return stale; // keep serving an old logo through an outage
    if (result.status === 'found') {
      await store.saveLogo(key, { status: 'found', contentType: result.contentType, image: result.image });
      return { contentType: result.contentType, image: result.image };
    }
    if (stale && result.status === 'pending') return stale;
    // 'missing' rows mark a 202 with content_type 'pending' so it is retried sooner.
    await store.saveLogo(key, { status: 'missing', contentType: result.status === 'pending' ? 'pending' : null });
    return null;
  }

  async function getLogo(key) {
    const path = upstreamPath(key);
    if (!path) return null;
    if (inFlight.has(key)) return inFlight.get(key);
    const p = load(key, path).finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  }

  return { getLogo, hasKey: () => !!token() };
}

module.exports = { createLogoService, REFRESH_MS, MISSING_MS, PENDING_MS, MAX_BYTES };
