'use strict';
// Double opt-in tokens for the waitlist. The raw token only ever exists in the
// emailed link; the database stores its sha256 hash, so a leaked table cannot
// be used to confirm anyone. Tokens are single use (db/waitlist.js clears the
// hash on confirm) and expire after 7 days.

const crypto = require('crypto');

const TOKEN_BYTES = 32;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// -> { token, tokenHash, expiresAt }
function newConfirmToken(now = Date.now()) {
  const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
  return { token, tokenHash: hashToken(token), expiresAt: new Date(now + TOKEN_TTL_MS) };
}

// Only a 64-char hex string can be a real token; anything else is rejected
// before it reaches the database.
function isWellFormedToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

function confirmUrl(token, base = process.env.BASE_URL) {
  const root = (base || 'https://hellomaal.com').replace(/\/+$/, '');
  return `${root}/waitlist/confirm?token=${encodeURIComponent(token)}`;
}

module.exports = { TOKEN_BYTES, TOKEN_TTL_MS, hashToken, newConfirmToken, isWellFormedToken, confirmUrl };
