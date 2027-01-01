'use strict';
// Log-in for the iPhone app. Off unless APP_SIGN_IN is exactly `on`.
//
//   1. The app opens GET /login/iphone in Apple's secure browser sheet with a
//      PKCE challenge (RFC 7636, S256) and a random state.
//   2. The member logs in on the ordinary pages: the invite gate, lockouts,
//      two-step codes and Google all apply unchanged. They then confirm.
//   3. The browser is sent to CALLBACK_URL with a one-minute, single-use code.
//   4. The app swaps the code and its PKCE verifier for its own key
//      (POST /api/app-sign-in/token) and sends it as a bearer token.
//
// attachAppSignIn turns a valid key into the signed-in member for /api routes.
// It runs before the cookie session, so a request with a key never reads,
// creates or saves a website session. Keys do nothing outside /api, so admin,
// billing and the website's own pages never accept one. routes/member-api.js
// lets the app read the membership and send feedback, and nothing else of those.
// routes/app-store.js takes purchases Apple has already signed.
const crypto = require('crypto');
const { safeError } = require('./safe-log');

// Fixed on purpose: a caller can never choose where a code is sent.
const CALLBACK_SCHEME = 'com.hellomaal.app';
const CALLBACK_URL = `${CALLBACK_SCHEME}:/signed-in`;
const START_PATH = '/login/iphone';
const KEY_PREFIX = 'hmapp_';
const KEY_RE = /^hmapp_[A-Za-z0-9_-]{43}$/;
const CODE_RE = /^[A-Za-z0-9_-]{43}$/;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const STATE_RE = /^[A-Za-z0-9_-]{22,128}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
// Longer than the 10 minutes an emailed code lasts.
const PENDING_TTL_MS = 20 * 60 * 1000;

// A key can read these but not change them: tokens, webhooks, shared access and
// partner consents would outlive the key's own sign-out, and logging in needs a
// browser session. Membership is changed on the website. Two-step sign-in can be
// changed, because a key alone isn't enough for it: routes/account-security.js
// asks for the password or an emailed code, then ends every key.
const READ_ONLY = ['/api/auth', '/api/v1/api-tokens', '/api/v1/webhooks', '/api/v1/collaboration', '/api/v1/partners', '/api/v1/membership'];
// The exceptions: what Settings › Family does in the app, so a partner can be
// invited and sharing changed on the phone. It can outlive the key's sign-out too,
// but it shows on that page and either person can end it there. Accountant access,
// documents and ownership shares stay website-only.
const HOUSEHOLD = '/api/v1/collaboration/households';
const FAMILY_CHANGES = [
  ['POST', /^$/],
  ['POST', /^\/\d+\/members$/],
  ['DELETE', /^\/\d+\/members\/\d+$/],
  ['DELETE', /^\/\d+\/invites\/\d+$/],
  ['POST', /^\/\d+\/leave$/],
  ['PUT', /^\/\d+\/shares\/[a-z_]+\/\d+$/],
];
const ANSWER_INVITE = /^\/api\/v1\/collaboration\/household-invites\/\d+\/(accept|decline)$/;
const isFamilyChange = (method, path) => (method === 'POST' && ANSWER_INVITE.test(path))
  || (path.startsWith(HOUSEHOLD) && FAMILY_CHANGES.some(([m, rest]) => m === method && rest.test(path.slice(HOUSEHOLD.length))));
// Staff tools: never with a key, not even to read.
const BLOCKED = ['/api/v1/admin'];
const isUnder = (path, prefixes) => prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

const isEnabled = (env = process.env) => String(env.APP_SIGN_IN || '').trim() === 'on';
const matches = (re, value) => typeof value === 'string' && re.test(value);
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const challengeFor = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');
const createCode = () => crypto.randomBytes(32).toString('base64url');
const createKey = () => KEY_PREFIX + crypto.randomBytes(32).toString('base64url');

/** The start request's parameters, or null when either is malformed. */
function parseStart(query) {
  const { code_challenge: challenge, state } = query || {};
  return matches(CHALLENGE_RE, challenge) && matches(STATE_RE, state) ? { challenge, state } : null;
}

/** A log-in the app started in this browser and that is still fresh, or null. */
function pendingSignIn(req, now = Date.now()) {
  const pending = isEnabled() && req.session ? req.session.appSignIn : null;
  return pending && now - Number(pending.at || 0) < PENDING_TTL_MS ? pending : null;
}

/** Where to go after logging in when the app started it, or null. */
function resumePath(req) {
  const pending = pendingSignIn(req);
  return pending ? `${START_PATH}?${new URLSearchParams({ code_challenge: pending.challenge, state: pending.state })}` : null;
}

function deviceName(value) {
  if (typeof value !== 'string') return 'iPhone';
  return value.slice(0, 200).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 60) || 'iPhone';
}

// Stands in for the express-session object for one request. Nothing is stored:
// the key is checked again on the next request.
function memorySession(req, values) {
  const later = (cb) => { if (cb) setImmediate(cb); };
  const session = { ...values };
  const methods = {
    save(cb) { later(cb); return this; },
    touch() { return this; },
    reload(cb) { later(cb); return this; },
    regenerate(cb) { req.session = memorySession(req, {}); later(cb); return this; },
    destroy(cb) { delete req.session; later(cb); return this; },
  };
  for (const [name, value] of Object.entries(methods)) Object.defineProperty(session, name, { value });
  return session;
}

function bearerKey(req) {
  const value = String(req.get('authorization') || '');
  if (value.length > 200 || !/^bearer /i.test(value)) return null;
  const key = value.slice(7).trim();
  return key.startsWith(KEY_PREFIX) ? key : null;
}

function createAttachAppSignIn({ db = require('../db/app-sign-in') } = {}) {
  return async function attachAppSignIn(req, res, next) {
    const path = req.path.toLowerCase();
    if (!isEnabled() || !path.startsWith('/api/')) return next();
    const key = bearerKey(req);
    if (!key) return next();
    // Express 4 matched '/api//v1/…' to the same routes as '/api/v1/…', which would
    // step around READ_ONLY below. Express 5 doesn't, but refuse it here anyway:
    // the app never sends such an address.
    if (path.includes('//')) return res.status(400).json({ error: 'Bad request' });
    let member;
    try {
      member = KEY_RE.test(key) ? await db.findByKey(hash(key)) : null;
    } catch (err) {
      console.error('[app-sign-in] key check failed:', safeError(err));
      return res.status(503).json({ error: 'HelloMaal is busy. Please try again.' });
    }
    if (!member) return res.status(401).json({ error: 'Not authenticated', code: 'app_sign_in_ended' });
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (isUnder(path, BLOCKED) || (isUnder(path, READ_ONLY) && !reading && !isFamilyChange(req.method, path))) {
      return res.status(403).json({ error: 'Please do this on the HelloMaal website.', code: 'website_only' });
    }
    req.appSignIn = { id: member.id };
    req.session = memorySession(req, {
      userId: member.userId, credentialVersion: member.credentialVersion, email: member.email,
      name: member.name, provider: member.provider, emailVerified: member.emailVerified,
    });
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

module.exports = {
  CALLBACK_SCHEME, CALLBACK_URL, START_PATH, CODE_RE, VERIFIER_RE, KEY_RE,
  isEnabled, matches, hash, challengeFor, createCode, createKey,
  parseStart, pendingSignIn, resumePath, deviceName, createAttachAppSignIn,
};
