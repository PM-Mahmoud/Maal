// lib/rate-limiters.js
// Shared rate-limiter instances. Import from routes to avoid redefining per-file.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { clientIP } = require('./origin-lock');
const { tokenBucketLimiter } = require('./token-bucket');

const keyGenerator = (req) => ipKeyGenerator(clientIP(req));

// Auth routes: strict — 10 requests per minute per IP
const authLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' },
});

// OTP resend: very strict — 3 per 10 minutes per IP
const otpLimiter = rateLimit({
  keyGenerator,
  windowMs: 10 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Please wait 10 minutes.' },
});

// Public market data (indices, news): 60 requests per minute per IP
const marketDataLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' },
});

// Per signed-in user (IP as a fallback), so rotating IPs doesn't dodge the cap.
const userKey = (req) => (req.session && req.session.userId ? `user:${req.session.userId}` : keyGenerator(req));

// Ask Maal chat (POST /v1/advisor/message and /stream): a token bucket per
// user. A burst of up to 20 messages, then one more every 3 seconds (20 a
// minute sustained). The monthly plan quota caps total spend; this stops a
// burst of model calls.
const aiLimiter = tokenBucketLimiter({
  keyGenerator: userKey,
  capacity: 20,
  refillPerSec: 20 / 60,
  message: { error: 'Too many requests. Please slow down.' },
});

// CSP violation reports (POST /csp-report): browsers batch these, but a broken
// page can still fire many. Cap per IP so the endpoint can't flood the logs.
const cspReportLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: false,
  legacyHeaders: false,
  message: '',
});

// Per signed-in user (IP as a fallback), so rotating IPs doesn't dodge the cap.
// A request authenticated by a valid API token is keyed by the token's owner
// (set by attachTokenPrincipal), never by IP.
const principalKey = (req) => {
  if (req.session && req.session.userId) return `user:${req.session.userId}`;
  if (req.tokenPrincipalUserId) return `user:${req.tokenPrincipalUserId}`;
  return keyGenerator(req);
};

// Resolves a valid bearer API token to its owner before rate limiting, so the
// limiter budget is per user for both session and token callers. Invalid or
// missing credentials fall through (and are limited per IP); the handler still
// performs authentication and scope checks.
async function attachTokenPrincipal(req, res, next) {
  try {
    if (!(req.session && req.session.userId)) {
      const { resolvePrincipal } = require('../services/extensibility');
      const principal = await resolvePrincipal(req);
      // Kept on the request so the handler's own resolvePrincipal() reuses it
      // instead of looking the token up (and stamping last_used_at) twice.
      req.tokenPrincipal = principal || null;
      if (principal && principal.userId) req.tokenPrincipalUserId = principal.userId;
    }
  } catch (error) {
    // Fall back to per-IP limiting; the handler reports authentication errors.
  }
  next();
}

// Data export (Settings → Download my data): building the zip reads every
// table for the user, so cap it per authenticated user (IP as a fallback).
const dataExportLimiter = rateLimit({
  keyGenerator: principalKey,
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You have downloaded your data a few times already. Please try again in 15 minutes.' },
});

// Public endpoints that email an address the caller typed (waitlist
// confirmation, emailed quick score): 5 per hour per IP.
const publicEmailLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many requests, please try again later.' },
});

// Public forms (contact, waitlist): each submission stores a row and can send
// an email, so cap per IP. Real visitors submit once or twice.
const formLimiter = rateLimit({
  keyGenerator,
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many submissions. Please try again in 15 minutes.' },
});

// Statement imports write rows in bulk, so cap per signed-in user.
const importLimiter = rateLimit({
  keyGenerator: (req) => (req.session && req.session.userId ? `user:${req.session.userId}` : keyGenerator(req)),
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many imports in a short time. Please try again in 15 minutes.' },
});

const RADAR_EVALUATION_LIMIT = 6;
const RADAR_WINDOW_MS = 15 * 60 * 1000;
const radarLimitMessage = { error: 'You have checked your radars a few times already. Please try again in 15 minutes.' };

// Limit requests separately so empty and rejected batches cannot flood the DB.
const radarEvaluateLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: RADAR_WINDOW_MS,
  max: RADAR_EVALUATION_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  message: radarLimitMessage,
});

// Like the request limiter, the budget lives in this process. Reserve all of
// a batch synchronously before any provider calls, including under concurrency.
const radarEvaluationWindows = new Map();
function reserveRadarEvaluations(userId, count, res) {
  if (count === 0) return true;
  if (count > RADAR_EVALUATION_LIMIT) {
    res.status(422).json({ error: `Run all can check up to ${RADAR_EVALUATION_LIMIT} active radars. Run individual radars instead.` });
    return false;
  }
  const now = Date.now();
  const key = String(userId);
  let window = radarEvaluationWindows.get(key);
  if (!window || window.resetAt <= now) {
    window = { used: 0, resetAt: now + RADAR_WINDOW_MS };
    radarEvaluationWindows.set(key, window);
    setTimeout(() => {
      if (radarEvaluationWindows.get(key) === window) radarEvaluationWindows.delete(key);
    }, RADAR_WINDOW_MS).unref();
  }
  if (window.used + count > RADAR_EVALUATION_LIMIT) {
    res.set('Retry-After', String(Math.ceil((window.resetAt - now) / 1000)));
    res.status(429).json(radarLimitMessage);
    return false;
  }
  window.used += count;
  return true;
}

module.exports = { publicEmailLimiter, authLimiter, otpLimiter, marketDataLimiter, aiLimiter, cspReportLimiter, dataExportLimiter, attachTokenPrincipal, principalKey, formLimiter, importLimiter, radarEvaluateLimiter, RADAR_EVALUATION_LIMIT, reserveRadarEvaluations };
