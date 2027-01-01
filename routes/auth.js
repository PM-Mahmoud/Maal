// routes/auth.js

const { safeError } = require('../lib/safe-log');
const { clearSessionCookie } = require('../lib/session-cookie');
const express = require('express');
const router = express.Router();
const { authLimiter, otpLimiter, codeEntryLimiter } = require('../lib/rate-limiters');
const { clientIP } = require('../lib/origin-lock');
const crypto = require('crypto');
const { body, validationResult } = require('express-validator');

const {
  findUserByEmail, findUserById,
  setOtp, consumeOtp,
  resetFailedAttempts, recordLogin, linkGoogle,
} = require('../db/users');
const otpLockoutDb = require('../db/otp-lockout');
const { hashIp } = require('../lib/otp-lockout');

const { sendEmail } = require('../services/email');
const { sendOtpEmail } = require('../services/auth-otp-email');
const authEmails = require('../services/auth-emails');
const { LOGIN_ERROR, verifyPasswordLogin } = require('../services/password-auth');
const securityEvents = require('../lib/security-events');
const { startSecondStep } = require('../services/second-step');
const { sendResetLink } = require('../services/reset-link');
const { requestSignup, signupBindingHash } = require('../services/signup-verification');
const waitlistAccess = require('../services/waitlist-access');
const { isGateOn } = require('../lib/waitlist-gate');
const { signupBlockReason, DISPOSABLE_MESSAGE } = require('../services/signup-guard');
const { turnstileConfig } = require('../lib/turnstile');

// Sign-up pages render the Turnstile widget when it is configured.
function withTurnstile(req, res, next) {
  const config = turnstileConfig();
  res.locals.turnstileSiteKey = config ? config.siteKey : '';
  next();
}
const OTP_TTL          = 10 * 60 * 1000;    // 10 minutes

// ─── Helpers ──────────────────────────────────────────────────────────────────

function generateOtp() {
  // Use crypto.randomInt for cryptographically secure OTP generation
  return crypto.randomInt(100000, 1000000).toString();
}

async function sendTwoFactorPasswordNotice(user) {
  await sendEmail({ to: user.email, ...authEmails.twoFactorPasswordNoticeEmail() });
}

// New-account password rules (8–64 chars, upper, lower, number, special) —
// shared with the sign-up page's live checklist.
const { passwordStrengthError } = require('../lib/password-rules');
const { safeRedirectPath, loginPath } = require('../lib/auth-tokens');
const appSignIn = require('../lib/app-sign-in');
const { memberIn } = require('../lib/account-switch');

// ─── Page: /login ─────────────────────────────────────────────────────────────

// Messages for the ?error= codes routes/oauth.js redirects back with.
const LOGIN_ERRORS = {
  google_not_configured: 'Google sign-in isn’t available right now. Please sign in with your email.',
  google_denied: 'Google sign-in was cancelled. Try again, or sign in with your email.',
  invalid_state: 'That Google sign-in expired. Please try again.',
  google_token_failed: 'We couldn’t finish signing you in with Google. Please try again.',
  no_email: 'Your Google account didn’t share an email address, so we couldn’t sign you in.',
  google_failed: 'We couldn’t finish signing you in with Google. Please try again.',
};

// Where to go after signing in: ?next= (or the legacy ?redirect=), carried
// through the forms as a hidden field. Only same-site paths survive.
function requestedNext(req) {
  // The Google link screen has no ?next= of its own; routes/oauth.js kept it.
  const link = req.body && req.body.from === 'google-link' && req.session.pendingGoogleLink;
  const raw = (link && link.next) || (req.body && req.body.next) || req.query.next || req.query.redirect;
  const safe = safeRedirectPath(raw, '');
  return safe || '';
}

function renderLogin(req, res, locals) {
  const errorKind = locals && locals.error === LOGIN_ERROR ? 'credentials' : null;
  // Kept by the browser, it could later say "signed out" when that's no longer true.
  res.set('Cache-Control', 'no-store');
  const next = requestedNext(req);
  // Set when the iPhone app opened this page for its own account (lib/account-switch.js).
  const appMember = memberIn(next);
  res.render('auth-login', {
    layout: false, error: null, notice: null, email: '', next, errorKind, fromApp: !!appMember,
    otherAccount: !!appMember && !!req.session.userId && appMember !== String(req.session.userId), current: null, signedOut: !req.session.userId, ...locals,
  });
}

// HEL-219: an already logged-in browser sees "Continue as <name>" on /login (and
// /signup sends it there) instead of being skipped straight into the app.
function currentAccount(req) {
  if (!req.session.userId) return null;
  return { name: req.session.name || '', email: req.session.email || '' };
}

router.get('/login', (req, res) => {
  if (req.session.userId) return renderLogin(req, res, { current: currentAccount(req) });
  const error = LOGIN_ERRORS[req.query.error] || null;
  const notice = req.query.signed_out ? 'You’ve been logged out. See you soon.'
    : req.query.reset ? 'Your password has been reset. Sign in with your new password.'
    : null;
  renderLogin(req, res, { error, notice, email: '' });
});

router.post('/login', authLimiter,
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty(),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return renderLogin(req, res, { error: LOGIN_ERROR, email: req.body.email });
    }

    // The Google link screen posts here; a wrong password goes back to that screen,
    // and the address always comes from the pending link, never the form.
    const linking = req.body.from === 'google-link' && !!req.session.pendingGoogleLink;
    const email = linking ? req.session.pendingGoogleLink.email : req.body.email;
    const { password } = req.body;
    const user = await verifyPasswordLogin(email, password);
    if (!user) {
      securityEvents.record(req, 'sign_in_failed', { email, method: 'password' });
      if (linking) return req.session.save(() => res.redirect('/auth/google/link-required?error=1'));
      return renderLogin(req, res, { error: LOGIN_ERROR, email });
    }

    // Check email verified
    if (!user.email_verified) {
      // Resend OTP and send to verify page
      const otp = generateOtp();
      await setOtp(user.id, otp, new Date(Date.now() + OTP_TTL), { purpose: 'verify' });
      try { await sendOtpEmail(user.email, user.name, otp); }
      catch (e) { console.error('[login] OTP email failed (continuing to /verify-email):', safeError(e)); }
      req.session.pendingEmail = user.email;
      // Unverified existing account finishing signup verification → onboarding.
      req.session.otpPurpose = 'verify';
      return req.session.save(() => res.redirect('/verify-email'));
    }

    // Two-factor authentication — verified password, now require an email code.
    // Reuses the OTP machinery: /verify-email completes the sign-in.
    if (user.two_factor_enabled) {
      // HEL-230: /verify-email only accepts a 2FA user's code after this step.
      // A waiting Google link is finished there too, once the code is right.
      req.session.linkGoogleAfterCode = !!req.session.pendingGoogleLink;
      await startSecondStep(req, user, { next: requestedNext(req) });
      return res.redirect('/verify-email');
    }

    await resetFailedAttempts(user.id);
    await recordLogin(user.id, clientIP(req));
    securityEvents.record(req, 'sign_in', { userId: user.id, method: 'password' });

    // SECURITY: regenerate session ID before writing auth state (prevents session fixation)
    const pendingLink = req.session.pendingGoogleLink || null;
    const next = appSignIn.resumePath(req) || requestedNext(req) || '/app';
    req.session.regenerate(async (regenErr) => {
      if (regenErr) { console.error('[login] Session regenerate error:', safeError(regenErr)); return res.status(500).render('error', { layout: false, message: 'Session error.' }); }
      req.session.userId = user.id;
      req.session.credentialVersion = user.credential_version;
      req.session.email = user.email;
      req.session.name = user.name;
      req.session.provider = user.provider;
      req.session.emailVerified = true;

      // Complete any pending Google account link after password confirmation.
      await completeGoogleLink(pendingLink, user);

      req.session.save((err) => {
        if (err) console.error('[login] Session save error:', safeError(err));
        // SECURITY: ?next= is validated by safeRedirectPath (no open redirect).
        res.redirect(next);
      });
    });
  }
);

// Finishes linking the Google account this browser came back with, once the
// member has proved the HelloMaal account is theirs. A failure never blocks
// the log-in: Google asks to link again next time.
async function completeGoogleLink(link, user) {
  if (!link || user.email.toLowerCase() !== String(link.email).toLowerCase()) return;
  try {
    if (await linkGoogle(user.id, link.googleId, user.credential_version)) console.log('[oauth] Linked Google account after log-in');
  } catch (e) { console.error('[oauth] Google link failed after login:', safeError(e)); }
}

// ─── Page: /signup ────────────────────────────────────────────────────────────

router.get('/signup', withTurnstile, (req, res) => {
  // HEL-219: show the "Continue as" screen rather than skipping into the app.
  if (req.session.userId) return res.redirect('/login');
  const error = req.query.invite === 'required' ? waitlistAccess.NOT_INVITED_MESSAGE
    : req.query.blocked === 'disposable' ? DISPOSABLE_MESSAGE : null;
  // Arrived through a friend's referral link: no invite-only notice.
  const referred = !!req.session.referralCode;
  const gated = isGateOn() && !referred;
  // While the gate is on, say so before asking for any details. Every address
  // gets this same page, so it shows nothing about who is invited (HEL-347).
  // INVITED_SIGNUP_PATH (invite emails, "I have an invite") opens the form.
  const closed = gated && !error && req.query.invited !== '1';
  res.render('auth-signup', { layout: false, error, notInvited: req.query.invite === 'required', closed, gated, referred, email: '', name: '' });
});

router.post('/signup', authLimiter, withTurnstile,
  body('name').trim().isLength({ min: 1, max: 100 }),
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 8, max: 64 }),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.render('auth-signup', { layout: false, error: 'Please fill in all fields. Password must be 8 to 64 characters.', email: req.body.email, name: req.body.name });
    }

    const { name, email, password } = req.body;

    // Password strength
    const strengthError = passwordStrengthError(password);
    if (strengthError) {
      return res.render('auth-signup', { layout: false, error: strengthError, email, name });
    }

    const blocked = await signupBlockReason(req, email);
    if (blocked) return res.render('auth-signup', { layout: false, error: blocked, email, name });

    await requestSignup(req, { email, name, password });
    req.session.save((err) => {
      if (err) console.error('[signup] Session save error:', safeError(err));
      res.redirect('/verify-email');
    });
  }
);

// ─── API: /login/email-code — request a passwordless sign-in code ────────────

router.post('/login/email-code', authLimiter,
  body('email').isEmail().normalizeEmail(),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return renderLogin(req, res, { error: 'Please enter a valid email address.', email: req.body.email || '' });
    }

    // From the Google link screen, for members with no password: the address
    // always comes from the pending link, never the form.
    const linking = req.body.from === 'google-link' && !!req.session.pendingGoogleLink;
    const email = linking ? req.session.pendingGoogleLink.email : req.body.email;
    const user = await findUserByEmail(email);
    if (user && user.two_factor_enabled) {
      // HEL-230: an emailed code alone can't sign in a 2FA account, so don't
      // issue one. Tell the owner to use their password; the page response
      // stays the same as for any other address.
      try { await sendTwoFactorPasswordNotice(user); }
      catch (e) { console.error('[login/email-code] 2FA notice email failed:', safeError(e)); }
    } else if (user) {
      const otp = generateOtp();
      // Finishing a sign-up this way in the browser that started it keeps the
      // password chosen there; consumeOtp still checks it is the same browser.
      const keepPending = !user.email_verified && !!signupBindingHash(req.session, email);
      await setOtp(user.id, otp, new Date(Date.now() + OTP_TTL), { purpose: 'login', keepPending });
      await sendOtpEmail(email, user.name, otp, 'login');
    }

    req.session.pendingEmail = email;
    req.session.otpPurpose = 'login';
    req.session.linkGoogleAfterCode = linking;
    // This is not the second step, even if one was started earlier.
    delete req.session.twoFactorPasswordUserId;
    req.session.postLoginRedirect = requestedNext(req) || null;
    req.session.save(() => res.redirect('/verify-email'));
  }
);

// ─── API: /signup/email-code — passwordless account creation ─────────────────

router.post('/signup/email-code', authLimiter, withTurnstile,
  body('name').trim().isLength({ min: 1, max: 100 }),
  body('email').isEmail().normalizeEmail(),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.render('auth-signup', { layout: false, error: 'Please enter your name and a valid email address.', email: req.body.email || '', name: req.body.name || '' });
    }

    const { name, email } = req.body;
    const blocked = await signupBlockReason(req, email);
    if (blocked) return res.render('auth-signup', { layout: false, error: blocked, email, name });
    await requestSignup(req, { email, name });
    req.session.save((err) => {
      if (err) console.error('[signup/email-code] Session save error:', safeError(err));
      res.redirect('/verify-email');
    });
  }
);

// ─── Page: /verify-email (OTP entry) ─────────────────────────────────────────

// `purpose` only changes the copy on the code screen (views/auth-verify-otp.ejs):
// 'login' = passwordless or 2FA sign-in, anything else = confirming a new email.
// Two-step screens show the address masked (a•••@example.com).
function maskEmail(email) {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return '';
  return `${local.slice(0, 1)}•••@${domain}`;
}

// The password step only counts for as long as the emailed code it unlocks.
function twoFactorStepFresh(session) {
  return Number.isFinite(session.twoFactorApprovedAt) && Date.now() - session.twoFactorApprovedAt < OTP_TTL;
}

function hasCurrentPasswordStep(session, user) {
  return session.twoFactorPasswordUserId === user.id && twoFactorStepFresh(session) &&
    session.twoFactorCredentialVersion !== undefined &&
    session.twoFactorCredentialVersion === user.credential_version;
}

function otpPurpose(req) {
  if (req.session.otpPurpose === 'login') return req.session.twoFactorPasswordUserId ? 'twofactor' : 'login';
  return req.session.otpPurpose === 'signup' ? 'signup' : 'verify';
}

function renderOtp(req, res, locals) {
  const purpose = otpPurpose(req);
  res.render('auth-verify-otp', {
    layout: false, error: null, purpose, gated: isGateOn(), maskedEmail: maskEmail(locals && locals.email), ...locals,
  });
}

router.get('/verify-email', (req, res) => {
  const email = req.session.pendingEmail || req.query.email || '';
  if (!email) return res.redirect('/signup');
  renderOtp(req, res, { email, error: null });
});

// A public failure must not reveal whether an account or its attempt limits exist.
const OTP_VERIFICATION_ERROR = 'We couldn’t verify that code. Check your latest email or try again later.';

const verifyLimiter = codeEntryLimiter((req, res) => {
  res.status(429);
  renderOtp(req, res, {
    email: typeof req.body.email === 'string' ? req.body.email : '',
    error: 'There have been a lot of codes entered from your network. Please wait 10 minutes, then try again.',
  });
});

router.post('/verify-email', verifyLimiter, async (req, res) => {
  const [email, code] = [req.body.email, req.body.code].map((v) => (typeof v === 'string' ? v : ''));
  if (!email || !code) {
    return renderOtp(req, res, { email, error: 'Please enter the 6-digit code.' });
  }

  // HEL-235 brute-force lock: every guess is reserved per (account, network)
  // before the code is checked, with a higher account-wide daily ceiling, so a
  // stranger cannot lock the real owner out from another network.
  const userForLock = await findUserByEmail(email).catch(() => null);
  if (userForLock) {
    const reserved = await otpLockoutDb.reserveOtpAttempt(userForLock.id, hashIp(clientIP(req)));
    if (!reserved.allowed) {
      return renderOtp(req, res, { email, error: OTP_VERIFICATION_ERROR });
    }
  }

  // HEL-291: redeem atomically. One statement burns the code, marks the email
  // verified and activates the password issued with this exact signup code (a
  // sign-in code discards any unactivated password instead).
  // The pending signup password is activated only in the browser that chose it.
  const redeemed = await consumeOtp(email, code.trim(), {
    passwordUserId: twoFactorStepFresh(req.session) ? req.session.twoFactorPasswordUserId || null : null,
    passwordCredentialVersion: req.session.twoFactorCredentialVersion ?? null,
    bindingHash: signupBindingHash(req.session, email),
  });
  if (!redeemed) {
    if (userForLock) securityEvents.record(req, 'sign_in_failed', { userId: userForLock.id, method: 'email_code' });
    return renderOtp(req, res, { email, error: OTP_VERIFICATION_ERROR });
  }
  if (redeemed.twoFactorBlocked) {
    // HEL-230: the code is only the second step for 2FA accounts. It has been
    // burned so it can't be replayed; send the user back to the password step.
    return renderOtp(req, res, { email, error: 'This account uses two-step sign-in. Log in with your password or Google first, then enter the code we email you.' });
  }
  const { user } = redeemed;

  await otpLockoutDb.clearOtpFailures(user.id);
  await recordLogin(user.id, clientIP(req));
  securityEvents.record(req, 'sign_in', { userId: user.id, method: user.two_factor_enabled ? 'two_factor' : 'email_code' });
  // A code requested from the sign-in page (not signup/2FA) is an existing user
  // logging in passwordlessly — send them straight to the dashboard, not onboarding.
  // Someone finishing an abandoned sign-up this way still gets the welcome steps.
  const isPasswordlessLogin = req.session.otpPurpose === 'login' && !(userForLock && !userForLock.email_verified);
  const loginNext = safeRedirectPath(req.session.postLoginRedirect, '/app');
  const appNext = appSignIn.resumePath(req);
  const viaGoogle = user.two_factor_enabled && req.session.twoFactorVia === 'google';
  if (req.session.linkGoogleAfterCode) await completeGoogleLink(req.session.pendingGoogleLink, user);

  // SECURITY: regenerate session ID to prevent fixation
  req.session.regenerate((regenErr) => {
    if (regenErr) { console.error('[verify-otp] Session regenerate error:', safeError(regenErr)); return res.status(500).render('error', { layout: false, message: 'Session error.' }); }
    req.session.userId = user.id;
    req.session.credentialVersion = user.credential_version;
    req.session.email = user.email;
    req.session.name = user.name;
    req.session.provider = viaGoogle ? 'google' : 'credentials';
    req.session.emailVerified = true;
    req.session.save((err) => {
      if (err) console.error('[verify-otp] Session save error:', safeError(err));
      // React app owns both destinations now: the EJS /dashboard is retired and
      // the EJS /onboarding wizard is legacy — new users get the React flow.
      // New accounts go through the welcome flow (onboarding v2, PR 4).
      // The iPhone app has its own welcome steps, so it always goes back there.
      res.redirect(appNext || (isPasswordlessLogin ? loginNext : '/welcome'));
    });
  });
});

// ─── API: /resend-otp ─────────────────────────────────────────────────────────

router.post('/resend-otp', otpLimiter, async (req, res) => {
  const email = req.body.email || req.session.pendingEmail;
  if (!email) return res.status(400).json({ error: 'No email' });

  // SECURITY: always return 200 regardless of whether user exists (prevents email enumeration)
  try {
    const user = await findUserByEmail(email);
    // Sign-in codes (passwordless / email 2FA) can be resent too, but only for
    // the address this browser is already mid-sign-in for.
    const resendingLoginCode = req.session.otpPurpose === 'login' &&
      typeof req.session.pendingEmail === 'string' &&
      req.session.pendingEmail.toLowerCase() === String(email).toLowerCase();
    // HEL-291: only the browser that started this signup may resend its code with
    // the pending password attached; any other resend issues a plain code, which
    // discards the unactivated password.
    const resendingSignupCode = req.session.otpPurpose === 'signup' &&
      typeof req.session.pendingEmail === 'string' &&
      req.session.pendingEmail.toLowerCase() === String(email).toLowerCase();
    // The same browser finishing that signup with a log-in code instead.
    const finishingSignup = resendingLoginCode && !!user && !user.email_verified && !!signupBindingHash(req.session, email);
    // HEL-230: a 2FA account only gets a code after its password step.
    const twoFactorBlocked = user && user.two_factor_enabled && !hasCurrentPasswordStep(req.session, user);
    // This browser passed the password step for this account, but that step has
    // expired (or the password changed since): say so instead of claiming a
    // code was sent. Only this browser's own session can reach this, so it
    // reveals nothing about whether an address is registered.
    if (twoFactorBlocked && req.session.twoFactorPasswordUserId === user.id) {
      return res.status(409).json({
        ok: false,
        code: 'password_step_expired',
        error: 'Your log-in timed out. Go back and log in again.',
      });
    }
    if (user && !twoFactorBlocked && (!user.email_verified || resendingLoginCode)) {
      const otp = generateOtp();
      // A 2FA sign-in code can't outlive the password step it belongs to,
      // so a resent code expires with that step rather than 10 minutes on.
      let expiresAt = Date.now() + OTP_TTL;
      if (user.two_factor_enabled && Number.isFinite(req.session.twoFactorApprovedAt)) {
        expiresAt = Math.min(expiresAt, req.session.twoFactorApprovedAt + OTP_TTL);
      }
      await setOtp(user.id, otp, new Date(expiresAt), { keepPending: resendingSignupCode || finishingSignup, resend: true, purpose: 'verify' });
      // HEL-235: resending must not clear failed guesses, or a stranger could
      // reset the lock by requesting new codes. Only a correct code clears them.
      await sendOtpEmail(email, user.name, otp, resendingLoginCode ? 'login' : 'verify');
    }
  } catch (e) {
    console.error('[resend-otp] error:', safeError(e));
  }
  res.json({ ok: true, message: 'If that email is registered and unverified, a new code has been sent.' });
});


// ─── Page: /forgot-password ────────────────────────────────────────────────────
// Figma "Resetting password from Logging in": Reset your password → Check your
// email. The "check your email" screen is shown for EVERY well-formed address
// (registered or not), and the lookup + token write + email run after the
// response is sent, so neither the copy nor the response time reveals whether
// an account exists.

router.get('/forgot-password', (req, res) => {
  res.render('auth-forgot-password', { layout: false, error: null, sent: false, email: '' });
});

router.post('/forgot-password', authLimiter,
  body('email').isEmail().normalizeEmail(),
  (req, res) => {
    if (!validationResult(req).isEmpty()) {
      return res.render('auth-forgot-password', { layout: false, error: 'Please enter a valid email address.', sent: false, email: req.body.email || '' });
    }
    // Respond first; do the work after (constant response time, no enumeration).
    setImmediate(() => {
      sendResetLink(req.body.email).catch((err) => console.error('[auth] Reset email failed:', safeError(err)));
    });
    res.render('auth-forgot-password', { layout: false, error: null, sent: true, email: '' });
  }
);

// ─── API: reset all my data (called from Settings) ────────────────────────────
// Removes the member's financial and app content (services/data-reset.js) and
// keeps their login, membership and security history. They stay signed in
// and start again from onboarding.
router.post('/api/account/reset', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not signed in.' });
  const { isResetConfirmed, RESET_CONFIRMATION } = require('../lib/data-reset');
  const confirmation = req.body && (req.body.confirmation || req.body.confirm);
  if (!isResetConfirmed(confirmation)) {
    return res.status(400).json({ error: `Type ${RESET_CONFIRMATION} to confirm.` });
  }
  try {
    await require('../services/data-reset').resetUserData(req.session.userId);
    securityEvents.record(req, 'data_reset', { userId: req.session.userId });
    res.json({ ok: true });
  } catch (err) {
    if (err.code === 'bank_consent_failed') {
      return res.status(502).json({ error: "We couldn't disconnect your bank, so nothing has been reset. Please try again, or contact support." });
    }
    if (err.code === 'storage_delete_failed') {
      return res.status(502).json({ error: "We couldn't remove your stored documents, so nothing has been reset. Please try again, or contact support." });
    }
    console.error('Reset data error:', safeError(err));
    res.status(500).json({ error: 'Your data could not be reset, and nothing was changed. Please try again.' });
  }
});

// ─── API: delete account (called from Settings) ───────────────────────────────

router.post('/api/account/delete', async (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Not signed in.' });
  const { isDeletionConfirmed, DELETION_CONFIRMATION } = require('../lib/collaboration');
  const confirmation = req.body && (req.body.confirmation || req.body.confirm);
  if (!isDeletionConfirmed(confirmation)) {
    return res.status(400).json({ error: `Type ${DELETION_CONFIRMATION} to confirm permanent deletion.` });
  }
  try {
    // Erasure (services/account-deletion.js): cancels Stripe billing first,
    // cascades every per-user table, purges other devices' sessions and
    // removes Vault files from object storage.
    const { findUserById } = require('../db/users');
    const user = await findUserById(req.session.userId);
    const result = await require('../services/account-deletion').deleteAccount(req.session.userId, undefined, {
      appStoreAcknowledged: req.body.appStoreAcknowledged === true,
    });
    if (!result.deleted) return req.session.destroy(() => res.status(404).json({ error: 'Account not found.' }));
    if (user && user.email) {
      sendEmail({ to: user.email, ...authEmails.accountDeletedEmail() }).catch((e) => console.error('[account-delete] confirmation email failed:', safeError(e)));
    }
    req.session.destroy(() => res.json({ ok: true }));
  } catch (err) {
    if (err.code === 'billing_cancel_failed') {
      return res.status(502).json({ error: "We couldn't cancel your membership, so nothing has been deleted. Please try again, or contact support." });
    }
    if (err.code === 'app_store_membership') {
      return res.status(409).json({ code: err.code, error: 'Apple keeps charging you until you cancel. In your iPhone’s Settings, tap your name, then Subscriptions. Nothing has been deleted.' });
    }
    if (err.code === 'bank_consent_failed') {
      return res.status(502).json({ error: "We couldn't disconnect your bank, so nothing has been deleted. Please try again, or contact support." });
    }
    if (err.code === 'storage_delete_failed') {
      return res.status(502).json({ error: "We couldn't remove your stored documents, so nothing has been deleted. Please try again, or contact support." });
    }
    console.error('Delete account error:', safeError(err));
    res.status(500).json({ error: 'Failed to delete account.' });
  }
});

// ─── Logout ────────────────────────────────────────────────────────────────────
// Figma "Logging out": Logout → the sign-in page. POST only (a GET that signs
// you out can be triggered by any <img> on another site); the session cookie is
// SameSite=Lax, so a cross-site form POST arrives without it and does nothing.
// The session row is destroyed server-side and the cookie cleared.
// The React app calls the JSON twin, POST /api/auth/logout (routes/api.js).


function logout(req, res) {
  if (req.session.userId) securityEvents.record(req, 'sign_out', { userId: req.session.userId });
  // "Use another account" on the Continue-as screen goes straight to a blank log-in form.
  // A page the iPhone app opened is kept, so logging in as the app's account ends there.
  const target = req.body && req.body.then === 'login' ? loginPath(req.body.next) : '/login?signed_out=1';
  req.session.destroy((err) => {
    if (err) console.error('[logout] session destroy failed:', safeError(err));
    clearSessionCookie(res);
    res.redirect(303, target);
  });
}

router.post('/logout', logout);
// Old bookmarks / links: never sign out on GET — just route to the right place.
router.get('/logout', (req, res) => res.redirect(req.session.userId ? '/app' : '/login'));

module.exports = router;
