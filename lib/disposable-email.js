'use strict';

// Blocks sign-ups from throwaway inbox services, so one person can't open
// trial after trial (each trial carries member AI limits). The list covers the
// common services; add more without a deploy through DISPOSABLE_EMAIL_DOMAINS
// (comma-separated). A subdomain of a listed domain is blocked too.

const BUILT_IN = [
  '10minutemail.com', '10minutemail.net', '20minutemail.com', '33mail.com',
  'anonaddy.me', 'burnermail.io', 'byom.de', 'discard.email', 'dispostable.com',
  'dropmail.me', 'emailondeck.com', 'fakeinbox.com', 'fakemail.net',
  'getairmail.com', 'getnada.com', 'guerrillamail.biz', 'guerrillamail.com',
  'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net',
  'guerrillamail.org', 'guerrillamailblock.com', 'grr.la', 'harakirimail.com',
  'inboxbear.com', 'inboxkitten.com', 'mail.tm', 'mail-temp.com', 'mailcatch.com',
  'maildrop.cc', 'mailinator.com', 'mailinator.net', 'mailnesia.com',
  'mailpoof.com', 'mintemail.com', 'moakt.com', 'mohmal.com', 'mytemp.email',
  'nada.email', 'sharklasers.com', 'spam4.me', 'spamgourmet.com', 'temp-mail.io',
  'temp-mail.org', 'tempail.com', 'tempmail.com', 'tempmail.dev', 'tempmail.net',
  'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'tmail.ws', 'tmpmail.net',
  'tmpmail.org', 'trashmail.com', 'trashmail.de', 'trashmail.net', 'yopmail.com',
  'yopmail.fr', 'yopmail.net',
];

function domainsFromEnv(value = process.env.DISPOSABLE_EMAIL_DOMAINS) {
  return String(value || '').split(',').map(d => d.trim().toLowerCase()).filter(Boolean);
}

function isDisposableEmail(email, extra = domainsFromEnv()) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 0) return false;
  const domain = String(email).slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  if (!domain) return false;
  const blocked = new Set([...BUILT_IN, ...extra]);
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (blocked.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

module.exports = { isDisposableEmail, BUILT_IN };
