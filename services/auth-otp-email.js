'use strict';

const { sendEmail } = require('./email');
const { safeError } = require('../lib/safe-log');
const { verificationCodeEmail, signInCodeEmail } = require('./auth-emails');

// purpose 'verify' = confirming a new account (Figma "Verification code" email);
// 'login' = passwordless or two-step sign-in code (Figma "Sign-in code" email).
async function sendOtpEmail(email, name, otp, purpose = 'verify') {
  const mail = purpose === 'login' ? signInCodeEmail({ code: otp }) : verificationCodeEmail({ name, code: otp });
  sendEmail({ to: email, ...mail })
    .catch(err => console.error('[auth] OTP email FAILED — user will not receive their code and will be stuck at /verify-email. Check RESEND_API_KEY / EMAIL_FROM (verified domain) in the host env and Resend dashboard Logs. Error:', safeError(err)));
}

module.exports = { sendOtpEmail };
