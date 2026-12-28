'use strict';
// Unsubscribe links for waitlist emails. Each row has its own random UUID
// (waitlist_emails.unsubscribe_token), which can only ever turn emails off, so
// the link works without logging in and never expires. The email address is
// never in the link.

const { SITE_ORIGIN } = require('./seo');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isUnsubscribeToken(token) {
  return typeof token === 'string' && UUID.test(token);
}

// Live links use the public site's final address, not BASE_URL: that one can
// redirect (the app host, or the bare domain to www), and mail apps send the
// one-click request as a POST and are not expected to follow a redirect.
function siteRoot(env = process.env) {
  return env.NODE_ENV === 'production' ? SITE_ORIGIN : (env.BASE_URL || SITE_ORIGIN).replace(/\/+$/, '');
}

function unsubscribeUrl(token, env = process.env) {
  return `${siteRoot(env)}/waitlist/unsubscribe?token=${encodeURIComponent(token)}`;
}

// RFC 8058: gives Gmail, Apple Mail and Outlook their own Unsubscribe button.
function unsubscribeHeaders(url) {
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
}

module.exports = { isUnsubscribeToken, siteRoot, unsubscribeUrl, unsubscribeHeaders };
