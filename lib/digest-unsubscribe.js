'use strict';
// Unsubscribe links for the daily summary email. The link works without logging
// in and can only turn that one email off. The token is the member's id and a
// signature over it, so nothing is stored and nobody can make a link for
// someone else.
const crypto = require('crypto');
const { siteRoot } = require('./waitlist-unsubscribe');

function sign(userId) {
  const secret = process.env.SESSION_SECRET || 'maal-dev-only-unsubscribe-key';
  return crypto.createHmac('sha256', secret).update(`digest-unsubscribe-v1:${userId}`).digest('hex');
}

const digestToken = (userId) => `${userId}.${sign(userId)}`;

/** The member's id, or null for anything that isn't a token we made. */
function userIdFromToken(token) {
  const m = typeof token === 'string' ? token.match(/^(\d{1,18})\.([0-9a-f]{64})$/) : null;
  if (!m) return null;
  return crypto.timingSafeEqual(Buffer.from(m[2], 'hex'), Buffer.from(sign(m[1]), 'hex')) ? m[1] : null;
}

const digestUnsubscribeUrl = (userId) => `${siteRoot()}/unsubscribe/daily-summary?token=${digestToken(userId)}`;

module.exports = { digestToken, userIdFromToken, digestUnsubscribeUrl };
