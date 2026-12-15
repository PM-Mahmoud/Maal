'use strict';

// HEL-235: limits for one-time sign-in code guesses.
//   - per (account, network): 5 guesses in any 15 minutes
//   - per account, all networks: 50 guesses in any rolling 24 hours
// Guesses are reserved before the code is checked (db/otp-lockout.js), so
// concurrent requests cannot overshoot the limits.
const crypto = require('crypto');
const { isIP } = require('node:net');
const { ipKeyGenerator } = require('express-rate-limit');

const IP_MAX = 5;
const IP_WINDOW_MINUTES = 15;
const ACCOUNT_MAX = 50;
const ACCOUNT_WINDOW_HOURS = 24;

function ipKey() {
  const secret = process.env.SESSION_SECRET || 'maal-dev-only-otp-key';
  return crypto.createHmac('sha256', secret).update('maal-otp-ip-v1').digest('hex');
}

// Raw IPs are never stored or logged.
function hashIp(ip) {
  // Canonicalize valid addresses without combining separate IPv6 addresses.
  const address = isIP(ip) ? ipKeyGenerator(ip, 128).replace(/\/128$/, '') : '';
  return crypto.createHmac('sha256', ipKey()).update(address).digest('hex');
}

function lockMessage(retryAt, now = Date.now()) {
  const mins = Math.max(1, Math.ceil((new Date(retryAt).getTime() - now) / 60000));
  return `Too many failed attempts. Try again in ${mins} minute(s).`;
}

module.exports = { IP_MAX, IP_WINDOW_MINUTES, ACCOUNT_MAX, ACCOUNT_WINDOW_HOURS, hashIp, lockMessage };
