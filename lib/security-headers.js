'use strict';
// Security headers and request guards for server.js, kept in one module so
// test/security-headers.test.js exercises the exact same configuration.
//
//  1. helmet(): the ENFORCED Content-Security-Policy (unchanged allowlist, plus
//     the Stripe Checkout form-action fix) and helmet's companion headers
//     (HSTS, nosniff, X-Frame-Options, Referrer-Policy, COOP, CORP, no
//     X-Powered-By).
//  2. Permissions-Policy: turn off powerful features the site never uses.
//  3. A strict, nonce-based CSP in REPORT-ONLY mode. It cannot block anything;
//     browsers report what it WOULD block to /csp-report. Once the reports are
//     quiet it can replace the enforced policy's 'unsafe-inline' script-src.
//     Templates put the per-request nonce on their <script> tags via
//     locals.cspNonce.
//  4. Fetch Metadata guard: reject state-changing requests (POST/PUT/PATCH/
//     DELETE) that a browser marks as cross-site. Backs up SameSite=Lax cookies
//     against CSRF. Server-to-server callers (Stripe webhook, cron) send no
//     Sec-Fetch-* headers and are unaffected.

const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');

const CSP_REPORT_PATH = '/csp-report';
const CSP_REPORT_GROUP = 'csp-endpoint';

// Enforced policy. helmet merges these over its defaults (base-uri 'self',
// object-src 'none', frame-ancestors 'self', script-src-attr 'none', …).
const ENFORCED_DIRECTIVES = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net', 'https://js.stripe.com'],
  styleSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
  fontSrc: ["'self'"],
  imgSrc: ["'self'", 'data:', 'https:'],
  connectSrc: ["'self'", 'https://api.stripe.com'],
  frameSrc: ["'self'", 'https://js.stripe.com', 'https://hooks.stripe.com'],
  // "Subscribe" is a form POST to /billing/checkout that 303-redirects to Stripe
  // Checkout. Browsers apply form-action to that redirect too, so 'self' alone
  // can block the hand-off to Stripe.
  formAction: ["'self'", 'https://checkout.stripe.com'],
};

// Features no page uses. Microphone stays available to our own origin for
// voice input in Ask Maal (Web Speech API). Clipboard and Web Share (invite
// links) are allowed by default for same-origin and are not listed.
const PERMISSIONS_POLICY = [
  'camera=()',
  'geolocation=()',
  'microphone=(self)',
  'payment=()',
  'usb=()',
  'browsing-topics=()',
].join(', ');

function reportOnlyPolicy(nonce) {
  return [
    // 'strict-dynamic' lets nonced scripts load their own dependencies (Vite's
    // lazy route chunks). 'unsafe-inline' https: are ignored by browsers that
    // understand nonces; they only keep very old browsers working.
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'report-sample' 'unsafe-inline' https:`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
    `report-uri ${CSP_REPORT_PATH}`,
    `report-to ${CSP_REPORT_GROUP}`,
  ].join('; ');
}

function headerMiddleware(req, res, next) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.locals.cspNonce = nonce;
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  res.setHeader('Reporting-Endpoints', `${CSP_REPORT_GROUP}="${CSP_REPORT_PATH}"`);
  res.setHeader('Content-Security-Policy-Report-Only', reportOnlyPolicy(nonce));
  next();
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function hostOf(value) {
  try { return new URL(value).host.toLowerCase(); } catch { return null; }
}

// The hosts this app answers as: the request's own Host plus BASE_URL's host.
function ownHosts(req) {
  const hosts = new Set();
  const own = (req.get('host') || '').toLowerCase();
  if (own) hosts.add(own);
  const base = hostOf((process.env.BASE_URL || '').trim());
  if (base) hosts.add(base);
  return hosts;
}

function hasSessionCookie(req) {
  const sessionCookie = require('./session-cookie');
  const cookie = req.get('cookie') || '';
  return cookie.split(';').some((part) => part.trim().startsWith(`${sessionCookie.name}=`));
}

// True when a browser request provably comes from our own origin. Fetch
// Metadata first (modern browsers), then Origin, then Referer. A browser
// 'same-site' request (a sibling subdomain) is NOT trusted on its own: it must
// also carry an Origin/Referer that is our host.
function isOwnOriginRequest(req) {
  const site = req.get('Sec-Fetch-Site');
  if (site === 'same-origin') return true;
  if (site === 'cross-site') return false;
  const hosts = ownHosts(req);
  const origin = req.get('Origin');
  if (origin) return origin !== 'null' && hosts.has(hostOf(origin));
  if (site === 'none') return true; // user-initiated navigation (typed URL, bookmark)
  const referer = req.get('Referer');
  if (referer) return hosts.has(hostOf(referer));
  return false;
}

// Central CSRF defence for cookie-authenticated, state-changing requests.
//  - POST/PUT/PATCH/DELETE carrying our session cookie must be provably
//    same-origin (see isOwnOriginRequest). Sibling-subdomain ('same-site') and
//    legacy browsers that send no Fetch Metadata are covered via Origin/Referer;
//    a cookie-bearing write with none of those signals is refused.
//  - Requests with no session cookie (Stripe/Basiq/Twilio/estate webhooks, cron
//    callers, the public forms) are not cookie-authenticated, so CSRF does not
//    apply to them; they keep using their own signatures. A browser-declared
//    cross-site write is still refused as before, except webhooks, which never
//    come from a browser.
function fetchMetadataGuard(req, res, next) {
  res.vary('Sec-Fetch-Site');
  res.vary('Origin');
  if (!UNSAFE_METHODS.has(req.method)) return next();
  if (req.path === CSP_REPORT_PATH) return next();
  const cookieAuthed = hasSessionCookie(req);
  const site = req.get('Sec-Fetch-Site');
  if (site === 'cross-site' || (cookieAuthed && !isOwnOriginRequest(req))) {
    return res.status(403).type('text/plain').send('Cross-site request blocked.');
  }
  next();
}

// For the few GET endpoints that act (start an import, spend export quota):
// refuse when the browser says the navigation did not originate from our own
// site. 'none' (typed URL / bookmark) is allowed; so is a same-origin
// Referer for browsers without Fetch Metadata.
function requireSameOriginIntent(req, res, next) {
  const site = req.get('Sec-Fetch-Site');
  if (site === 'same-origin' || site === 'none') return next();
  if (!site) {
    const referer = req.get('Referer');
    if (!referer || ownHosts(req).has(hostOf(referer))) return next();
  }
  return res.status(403).type('text/plain').send('Cross-site request blocked.');
}

const CSP_DIRECTIVES = new Set([
  'base-uri', 'connect-src', 'default-src', 'font-src', 'form-action', 'frame-ancestors',
  'frame-src', 'img-src', 'media-src', 'object-src', 'script-src', 'script-src-attr',
  'script-src-elem', 'style-src', 'style-src-attr', 'style-src-elem', 'worker-src',
]);
const CSP_BLOCK_TYPES = new Set(['inline', 'eval', 'wasm-eval', 'data', 'blob']);

function summariseReport(body) {
  // Legacy report-uri and the Reporting API both send untrusted text.
  const items = Array.isArray(body)
    ? body.filter((r) => r && r.type === 'csp-violation').map((r) => r.body || {})
    : body && body['csp-report'] ? [body['csp-report']] : [];
  return items.slice(0, 10).map((report) => {
    const directive = report.effectiveDirective || report['effective-directive'] || report['violated-directive'];
    const blocked = report.blockedURL || report['blocked-uri'];
    return {
      directive: CSP_DIRECTIVES.has(directive) ? directive : 'other',
      blocked: CSP_BLOCK_TYPES.has(blocked) ? blocked : 'other',
    };
  });
}

function cspReportHandler(req, res) {
  for (const report of summariseReport(req.body)) {
    console.warn(`[csp-report] ${report.directive} blocked=${report.blocked}`);
  }
  res.status(204).end();
}

// The React shell (public/app/index.html) is a static Vite build file: it holds
// no user data, so stamping the per-request nonce onto its own <script> tags is
// safe (this must never be done to HTML that contains user input). Read once
// and re-read only when the build file changes.
let shellCache = { mtimeMs: -1, html: '' };
function readShell(file) {
  const fs = require('fs');
  const { mtimeMs } = fs.statSync(file);
  if (mtimeMs !== shellCache.mtimeMs) shellCache = { mtimeMs, html: fs.readFileSync(file, 'utf8') };
  return shellCache.html;
}

function stampNonce(html, nonce) {
  return html.replace(/<script(?=[\s>])/g, `<script nonce="${nonce}"`);
}

// `transform` (optional) edits the shell before the nonce is stamped, e.g. to
// add the homepage's canonical and Open Graph tags.
function sendShell(res, file, transform) {
  const shell = readShell(file);
  const html = stampNonce(transform ? transform(shell) : shell, res.locals.cspNonce || '');
  // The nonce makes every response unique, so no ETag; no-cache keeps the
  // shell fresh after deploys while still allowing the back/forward cache.
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
}

function applySecurityHeaders(app, { reportLimiter } = {}) {
  app.use(helmet({
    contentSecurityPolicy: { directives: ENFORCED_DIRECTIVES },
    crossOriginEmbedderPolicy: false, // needed for Stripe iframes
  }));
  app.use(headerMiddleware);
  app.use(fetchMetadataGuard);
  const parseReport = express.json({
    type: ['application/csp-report', 'application/reports+json', 'application/json'],
    limit: '16kb',
  });
  const stack = [reportLimiter, parseReport, cspReportHandler].filter(Boolean);
  app.post(CSP_REPORT_PATH, ...stack);
}

module.exports = {
  applySecurityHeaders,
  fetchMetadataGuard,
  requireSameOriginIntent,
  isOwnOriginRequest,
  summariseReport,
  reportOnlyPolicy,
  stampNonce,
  sendShell,
  PERMISSIONS_POLICY,
  CSP_REPORT_PATH,
};
