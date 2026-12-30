// routes/oauth.js — Google OAuth via raw redirect (no passport dependency)
// Uses Google's OAuth 2.0 endpoint directly to avoid extra packages.

const { safeError } = require('../lib/safe-log');
const express = require('express');
const router = express.Router();
const https = require('https');
const { findUserByEmail, findUserByProvider, recordLogin } = require('../db/users');
const waitlist = require('../services/waitlist-access');
const { clientIP, visitorHost } = require('../lib/origin-lock');
const { safeRedirectPath, loginPath } = require('../lib/auth-tokens');
const { startSecondStep } = require('../services/second-step');

// The OAuth redirect_uri must exactly match a URI registered in Google Console
// AND the host the user's session cookie lives on. Production serves the site
// on www.hellomaal.com (apex 301s to www), so a hardcoded apex BASE_URL causes
// redirect_uri_mismatch / state failures. Derive the base from the visitor's
// host: on DigitalOcean the raw Host header is *.ondigitalocean.app.
function requestBase(req) {
  const host = visitorHost(req);
  if (host) return `${req.protocol}://${host}`;
  return process.env.BASE_URL || 'https://www.hellomaal.com';
}

function googleAuthUrl(state, base) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${base}/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'online',
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function exchangeCode(code, base) {
  const payload = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: `${base}/auth/google/callback`,
    grant_type: 'authorization_code',
  }).toString();

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'oauth2.googleapis.com',
      path: '/token',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(payload) },
    }, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function getGoogleProfile(accessToken) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'www.googleapis.com',
      path: '/oauth2/v3/userinfo',
      headers: { Authorization: `Bearer ${accessToken}` },
    }, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve(JSON.parse(body)));
    });
    req.on('error', reject);
    req.end();
  });
}

// ─── GET /auth/google — kick off OAuth ────────────────────────────────────────

router.get('/auth/google', (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID) {
    return res.redirect('/login?error=google_not_configured');
  }
  const state = require('crypto').randomBytes(16).toString('hex');
  req.session.oauthState = state;
  req.session.oauthBase = requestBase(req);
  req.session.oauthFromSignup = req.query.from === 'signup';
  req.session.oauthNext = safeRedirectPath(req.query.next, '') || null;
  req.session.save(() => res.redirect(googleAuthUrl(state, req.session.oauthBase)));
});

// ─── GET /auth/google/callback ────────────────────────────────────────────────

router.get('/auth/google/callback', async (req, res) => {
  const { code, state, error } = req.query;

  const { oauthState, oauthBase, oauthNext } = req.session;
  // Back to the log-in page, still knowing which page (and so which account) was asked for.
  const backToLogin = (reason) => {
    const to = loginPath(oauthNext);
    res.redirect(`${to}${to.includes('?') ? '&' : '?'}error=${reason}`);
  };

  if (error || !code) return backToLogin('google_denied');
  if (typeof state !== 'string' || !state ||
      typeof oauthState !== 'string' || !oauthState || state !== oauthState) {
    return backToLogin('invalid_state');
  }

  try {
    // Persist consumption even if token exchange or sign-in fails.
    delete req.session.oauthState;
    delete req.session.oauthBase;
    delete req.session.oauthFromSignup;
    delete req.session.oauthNext;
    await new Promise((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));

    // Token exchange must present the same redirect_uri used at kick-off.
    const tokens = await exchangeCode(code, oauthBase || requestBase(req));
    if (!tokens.access_token) return backToLogin('google_token_failed');

    const profile = await getGoogleProfile(tokens.access_token);
    if (!profile.email) return backToLogin('no_email');

    // Find or create user
    let isNewUser = false;
    let user = await findUserByProvider('google', profile.sub);
    if (!user) {
      user = await findUserByEmail(profile.email);
      if (user) {
        // SECURITY: Do NOT auto-link -- an attacker who controls a Google account
        // with a matching email could silently take over an existing password account.
        // Instead, store the Google profile in session and redirect to a consent page
        // where the user must first sign in with their existing password.
        req.session.pendingGoogleLink = {
          googleId: profile.sub,
          email: profile.email,
          name: profile.displayName || profile.name,
          next: oauthNext || null,
        };
        await new Promise((resolve, reject) => req.session.save(e => e ? reject(e) : resolve()));
        return res.redirect('/auth/google/link-required');
      } else {
        // Throwaway inboxes can hold a Google account too (signup-guard covers email sign-up).
        if (require('../lib/disposable-email').isDisposableEmail(profile.email)) {
          console.warn('[signup] blocked: disposable_email (google)');
          return res.redirect('/signup?blocked=disposable');
        }
        // Brand new user via Google — invite-only while the waitlist gate is on.
        const access = await waitlist.signupAccess(profile.email, req.session.referralCode);
        if (!access) return res.redirect('/signup?invite=required');
        user = await waitlist.createSignupUser(req, {
          email: profile.email,
          name: profile.name || profile.email,
          provider: 'google',
          providerId: profile.sub,
        }, access);
        if (!user) return res.redirect('/signup?invite=required');
        isNewUser = true;
        waitlist.recordJoined(profile.email);
        // Mark email verified immediately for OAuth users
        await require('../db/pool').query(
          `UPDATE users SET email_verified = true WHERE id = $1`, [user.id]
        );
      }
    }

    // Two-step log-in: Google is the first step, the emailed code the second.
    if (user.two_factor_enabled) {
      await startSecondStep(req, user, { next: oauthNext, via: 'google' });
      return res.redirect('/verify-email');
    }

    await recordLogin(user.id, clientIP(req));
    require('../lib/security-events').record(req, 'sign_in', { userId: user.id, method: 'google' });

    const appNext = require('../lib/app-sign-in').resumePath(req);
    // SECURITY: regenerate session ID to prevent fixation
    req.session.regenerate((regenErr) => {
      if (regenErr) { console.error('[oauth] Session regenerate error:', safeError(regenErr)); return backToLogin('google_failed'); }
      req.session.userId = user.id;
      req.session.credentialVersion = user.credential_version;
      req.session.email = user.email || profile.email;
      req.session.name = user.name || profile.name;
      req.session.provider = 'google';
      req.session.emailVerified = true;
      req.session.save((err) => {
        if (err) console.error('[oauth] Session save error:', safeError(err));
        // New Google accounts go through the welcome flow; returning users
        // land straight on the React app.
        res.redirect(appNext || (isNewUser ? '/welcome' : oauthNext || '/app'));
      });
    });
  } catch (err) {
    console.error('[oauth] Google callback error:', safeError(err));
    backToLogin('google_failed');
  }
});

// --- GET /auth/google/link-required -------------------------------------------
// Shown when a Google login matches an existing email/password account.
// The user must sign in with their password to confirm the link.

router.get('/auth/google/link-required', (req, res) => {
  if (!req.session.pendingGoogleLink) return res.redirect('/login');
  res.render('auth-google-link', {
    email: req.session.pendingGoogleLink.email,
    error: req.query.error ? 'That password isn’t right. Try again, or reset your password.' : null,
    layout: false, // full document; 'layout' here used to render the old landing page instead
  });
});

// Cancel on the link screen: forget the pending Google profile.
router.post('/auth/google/link-cancel', (req, res) => {
  const to = loginPath(req.session.pendingGoogleLink?.next);
  delete req.session.pendingGoogleLink;
  req.session.save(() => res.redirect(303, to));
});

module.exports = router;
