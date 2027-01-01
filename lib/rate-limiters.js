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

// Admin password: 5 tries per 15 minutes per IP, on top of Cloudflare Access.
const adminLoginLimiter = rateLimit({
  keyGenerator,
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many attempts. Please try again in 15 minutes.',
});

// Asking for an emailed code: very strict — 3 per 10 minutes per IP
const otpLimiter = rateLimit({
  keyGenerator,
  windowMs: 10 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You’ve asked for a few codes already. Please wait 10 minutes, then try again.' },
});

// Entering an emailed code: 30 per 10 minutes per IP, with its own budget. A
// home or office shares one address, so this is only a ceiling on bulk
// guessing; db/otp-lockout.js stops guesses at one account after 5. The page
// is a form, so the caller says how to show the refusal.
const codeEntryLimiter = (handler) => rateLimit({
  keyGenerator,
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler,
});

// iPhone app log-in pages and code swap: 30 requests per minute per IP. Its own
// budget, so a log-in in the browser sheet doesn't use up authLimiter's.
const appSignInLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' },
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

// Logo images (GET /api/v1/logos, HEL-195): per signed-in user. A long
// Transactions list asks for many logos at once; the browser caches them.
const logoLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again in a minute.' },
});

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

// Feedback and support messages (POST /feedback, POST /api/v1/feedback): each
// one stores a row and emails the team, so 10 an hour per member, shared by the
// website and the iPhone app. No skipFailedRequests: it also gives back requests
// the caller cut short, which are still saved and emailed.
const feedbackLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You’ve sent a few messages already. Please try again in an hour, or email support@hellomaal.com.' },
});

// Purchases the iPhone app hands over. Each one is a signature check, and the
// app sends what it holds again at every start, so allow for a few restarts.
const appStorePurchaseLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many tries in a short time. Please try again in 15 minutes.', code: 'busy' },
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

// Connecting a bank from the iPhone app: each start opens a session with the
// provider, and each finish decrypts a ticket (slow on purpose) and can queue an
// import. Two requests a bank, so 30 in 15 minutes leaves room to try again.
const bankConnectLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You’ve tried a few times already. Please wait 15 minutes, then try again.' },
});

module.exports = { bankConnectLimiter, publicEmailLimiter, authLimiter, appSignInLimiter, adminLoginLimiter, otpLimiter, codeEntryLimiter, marketDataLimiter, aiLimiter, cspReportLimiter, dataExportLimiter, attachTokenPrincipal, principalKey, formLimiter, feedbackLimiter, appStorePurchaseLimiter, importLimiter, logoLimiter };
