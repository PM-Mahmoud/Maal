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

function hashOtp(code) {
  return crypto.createHmac('sha256', otpKey()).update(String(code).trim()).digest('hex');
}

// HEL-291: HMAC of the random value a signup browser keeps in its session, so a
// database read never reveals a value that could activate a pending password.
function hashSignupBinding(value) {
  return crypto.createHmac('sha256', otpKey()).update('signup-binding:' + String(value)).digest('hex');
}

module.exports = { hashOtp, hashSignupBinding };
