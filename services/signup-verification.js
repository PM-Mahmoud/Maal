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

  delete req.session.signupPassword;
  if (user.email_verified) {
    sendEmail({ to: user.email, ...existingAccountEmail() }).catch(error => console.error('[signup] Existing account email failed:', safeError(error)));
  } else {
    const code = String(randomInt(100000, 1000000));
    await setOtp(user.id, code, new Date(Date.now() + OTP_TTL_MS), passwordHash);
    if (passwordHash) req.session.signupPassword = { email, hash: passwordHash };
    await sendOtpEmail(email, user.name, code);
  }

  req.session.pendingEmail = email;
  req.session.otpPurpose = 'signup';
  delete req.session.postLoginRedirect;
  return true;
}

function pendingSignupPassword(session, email) {
  if (session.otpPurpose === 'signup' && session.pendingEmail === email && session.signupPassword?.email === email) {
    return session.signupPassword.hash;
  }
  return null;
}

module.exports = { requestSignup, pendingSignupPassword };
