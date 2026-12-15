'use strict';

const { randomInt } = require('node:crypto');
const bcrypt = require('bcryptjs');
const { createUser, findUserByEmail, setOtp } = require('../db/users');
const waitlist = require('./waitlist-access');
const { onSignup } = require('./referrals');
const { sendOtpEmail } = require('./auth-otp-email');
const { sendEmail } = require('./email');
const { existingAccountEmail } = require('./auth-emails');
const { safeError } = require('../lib/safe-log');

const OTP_TTL_MS = 10 * 60 * 1000;

async function requestSignup(req, { email, name, password }) {
  if (!(await waitlist.canSignUp(email, req.session.referralCode))) return false;

  const passwordHash = password == null ? null : await bcrypt.hash(password, 12);
  let user = await findUserByEmail(email);
  if (!user) {
    let created = false;
    try {
      // HEL-291: the password is not stored on the account yet; it travels with
      // the emailed code and is activated only when that code is redeemed.
      user = await createUser({ email, name, provider: 'credentials' });
      created = true;
    } catch (error) {
      // A concurrent successful signup follows the ordinary existing-account path.
      if (error.code !== '23505') throw error;
      user = await findUserByEmail(email);
      if (!user) throw error;
    }
    if (created) {
      await waitlist.recordJoined(email);
      await onSignup(req, user);
    }
  }

  if (user.email_verified) {
    sendEmail({ to: user.email, ...existingAccountEmail() }).catch(error => console.error('[signup] Existing account email failed:', safeError(error)));
  } else {
    const code = String(randomInt(100000, 1000000));
    // A repeat signup for a still-unverified address replaces both the code and
    // the pending password (null for a passwordless signup).
    // HEL-291: a signed-out signup must never displace any live code that is not a
    // password-carrying signup code (a sign-in code the owner just asked for,
    // a verification code, a legacy row) with one carrying a pending password. In that case
    // nothing is written or emailed; the response below is unchanged.
    const written = await setOtp(user.id, code, new Date(Date.now() + OTP_TTL_MS), {
      pendingPasswordHash: passwordHash, purpose: passwordHash ? 'signup' : 'verify', protectNonSignup: true,
    });
    if (written) await sendOtpEmail(email, user.name, code);
  }

  req.session.pendingEmail = email;
  req.session.otpPurpose = 'signup';
  delete req.session.postLoginRedirect;
  return true;
}

module.exports = { requestSignup };
