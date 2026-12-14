'use strict';

// HEL-232: HMAC for one-time sign-in codes, so a database read never reveals
// a usable code. Keyed by OTP_HMAC_KEY, or derived from SESSION_SECRET
// (production refuses to start without it, see server.js).
const crypto = require('crypto');

function otpKey() {
  const explicit = (process.env.OTP_HMAC_KEY || '').trim();
  if (explicit) return explicit;
  const secret = process.env.SESSION_SECRET || 'maal-dev-only-otp-key';
  return crypto.createHmac('sha256', secret).update('maal-otp-v1').digest('hex');
}

function hashOtp(code, signupPasswordHash) {
  // Use a separate key for each password signup. bcrypt salts each hash, so
  // even two attempts using the same password have distinct code scopes.
  const key = signupPasswordHash
    ? crypto.createHmac('sha256', otpKey()).update('signup:' + signupPasswordHash).digest()
    : otpKey();
  return crypto.createHmac('sha256', key).update(String(code).trim()).digest('hex');
}

module.exports = { hashOtp };
