// lib/rate-limiters.js
// Shared rate-limiter instances. Import from routes to avoid redefining per-file.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { clientIP } = require('./origin-lock');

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

// AI chat: 20 requests per minute per IP
const aiLimiter = rateLimit({
  keyGenerator,
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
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

// Data export (Settings → Download my data): building the zip reads every
// table for the user, so cap it per signed-in user (IP as a fallback).
const dataExportLimiter = rateLimit({
  keyGenerator: (req) => (req.session && req.session.userId ? `user:${req.session.userId}` : keyGenerator(req)),
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You have downloaded your data a few times already. Please try again in 15 minutes.' },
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

// Per signed-in user (IP as a fallback), so rotating IPs doesn't dodge the cap.
const userKey = (req) => (req.session && req.session.userId ? `user:${req.session.userId}` : keyGenerator(req));

// Manual radar evaluation (POST /v1/alerts/evaluate): each run hits market data
// and the model, writes run/event rows and can email or SMS the user. Scheduled
// sweeps are the normal path, so a handful of manual runs per window is plenty.
const radarEvaluateLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 15 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'You have checked your radars a few times already. Please try again in 15 minutes.' },
});

// Phone-change verification SMS (POST /api/account/phone/send-code): each send
// is a paid text to a user-chosen number. Daily cap per signed-in user, on top
// of the per-IP otpLimiter and the per-session resend wait.
const phoneChangeDailyLimiter = rateLimit({
  keyGenerator: userKey,
  windowMs: 24 * 60 * 60 * 1000,
  max: 5,
  skipFailedRequests: true, // only texts actually sent count (not 400/429/502)
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification texts today. Please try again tomorrow.' },
});

module.exports = { authLimiter, otpLimiter, marketDataLimiter, aiLimiter, cspReportLimiter, dataExportLimiter, formLimiter, importLimiter, radarEvaluateLimiter, phoneChangeDailyLimiter };
