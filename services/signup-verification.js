'use strict';

const { randomInt, randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { findUserByEmail, setOtp } = require('../db/users');
const waitlist = require('./waitlist-access');
const { sendOtpEmail } = require('./auth-otp-email');
const { sendEmail } = require('./email');
const { existingAccountEmail, notInvitedEmail } = require('./auth-emails');
const { safeError } = require('../lib/safe-log');
const { hashSignupBinding } = require('../lib/otp-hash');

const OTP_TTL_MS = 10 * 60 * 1000;

// HEL-347: an address without an invite gets the same response as any other, so
// signup never shows who is on the list. The answer goes to the inbox instead,
// at most once a day per address so signup can't be used to flood a stranger.
const NOTICE_GAP_MS = 24 * 60 * 60 * 1000;
const noticeSentAt = new Map(); // oldest first

function noticeDue(email, now = Date.now()) {
  for (const [address, sentAt] of noticeSentAt) {
    if (now - sentAt < NOTICE_GAP_MS) break;
    noticeSentAt.delete(address);
  }
  if (noticeSentAt.has(email)) return false;
  noticeSentAt.set(email, now);
  return true;
}

async function requestSignup(req, { email, name, password }) {
  const access = await waitlist.signupAccess(email, req.session.referralCode);
  // Hashed for every address, so the response time doesn't give the answer away.
  const passwordHash = password == null ? null : await bcrypt.hash(password, 12);
  // HEL-291: the pending password can only be activated from this browser. The
  // random value lives in this session; the code row stores only its HMAC.
  const binding = passwordHash ? randomBytes(32).toString('hex') : null;
  let user = await findUserByEmail(email);
  let admitted = !!access;
  if (!user && access) {
    let created = false;
    try {
      // HEL-291: the password is not stored on the account yet; it travels with
      // the emailed code and is activated only when that code is redeemed.
      user = await waitlist.createSignupUser(req, { email, name, provider: 'credentials' }, access);
      // Null when the referral was used up in the meantime.
      if (user) created = true;
      else admitted = false;
    } catch (error) {
      // A concurrent successful signup follows the ordinary existing-account path.
      if (error.code !== '23505') throw error;
      user = await findUserByEmail(email);
      if (!user) throw error;
    }
    if (created) await waitlist.recordJoined(email);
  }

  if (user && user.email_verified) {
    sendEmail({ to: user.email, ...existingAccountEmail() }).catch(error => console.error('[signup] Existing account email failed:', safeError(error)));
  } else if (!admitted) {
    if (noticeDue(email)) {
      sendEmail({ to: email, ...notInvitedEmail() }).catch(error => console.error('[signup] Not invited email failed:', safeError(error)));
    }
  } else {
    const code = String(randomInt(100000, 1000000));
    // A repeat signup for a still-unverified address replaces both the code and
    // the pending password (null for a passwordless signup).
    // HEL-291: a signed-out signup must never displace any live code that is not a
    // password-carrying signup code (a sign-in code the owner just asked for,
    // a verification code, a legacy row) with one carrying a pending password. In that case
    // nothing is written or emailed; the response below is unchanged.
    const written = await setOtp(user.id, code, new Date(Date.now() + OTP_TTL_MS), {
      pendingPasswordHash: passwordHash, pendingBindingHash: binding ? hashSignupBinding(binding) : null,
      purpose: passwordHash ? 'signup' : 'verify', protectNonSignup: true,
    });
    if (written) await sendOtpEmail(email, user.name, code);
  }

  req.session.pendingEmail = email;
  req.session.otpPurpose = 'signup';
  // Set (or cleared) on every path, so the session looks the same whether or
  // not a code was written.
  if (binding) req.session.signupBinding = { email, value: binding };
  else delete req.session.signupBinding;
  delete req.session.postLoginRedirect;
}

// The HMAC to present at redemption: only for the address this browser signed
// up with. Null for every other browser.
function signupBindingHash(session, email) {
  const held = session && session.signupBinding;
  if (!held || typeof held.value !== 'string' || typeof held.email !== 'string') return null;
  if (held.email.toLowerCase() !== String(email || '').toLowerCase()) return null;
  return hashSignupBinding(held.value);
}

module.exports = { requestSignup, signupBindingHash };
