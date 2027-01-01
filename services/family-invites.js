'use strict';
// services/family-invites.js: the email that asks someone to share their money
// with a partner (HEL-406). The invite itself is a household_invites row; this
// link carries no secret, because only a log-in with that address can accept it.

const { safeError } = require('../lib/safe-log');
const { INVITED_SIGNUP_PATH, canonicalEmail } = require('../lib/waitlist-gate');
const { createRecipientThrottle } = require('../lib/recipient-throttle');
const users = require('../db/users');
const email = require('./email');
const { baseUrl, firstName, renderEmail, textVersion } = require('./auth-emails');

const FAMILY_PATH = '/app/settings/family';

// Two a day to one address, and ten a day from one member, so invites can't be used to flood an inbox.
const perRecipient = createRecipientThrottle({ max: 2 });
const perSender = createRecipientThrottle({ max: 10 });

/**
 * A first name safe to put in someone else's inbox. Only one plain word of up to
 * 20 letters passes (O’Brien keeps its apostrophe, Mary-Jane is Mary), so it
 * can't carry a link or a message. Scripts are listed, because some letters in
 * others look like dots or like nothing at all.
 */
const LETTERS = '[\\p{Lu}\\p{Ll}\\p{M}[\\p{Lo}&&[\\p{Script=Arabic}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Tamil}\\p{Script=Thai}\\u{AC00}-\\u{D7A3}]]]';
const ONE_NAME = new RegExp(`^${LETTERS}+(['’][\\p{Lu}\\p{Ll}]+)?$`, 'v');
function senderName(name) {
  const first = firstName(name).split('-')[0];
  return first.length <= 20 && ONE_NAME.test(first) ? first : 'Someone';
}

/** `member`: they already have a login, so the button opens the invite instead of sign-up. */
function familyInviteEmail({ from, member }) {
  const name = senderName(from);
  const heading = `${name} invited you to HelloMaal`;
  const body = 'See the money you share in one place. You each choose what to share, and nothing is shared until you do.';
  const button = { label: member ? 'See the invite' : 'Create your account', url: `${baseUrl()}${member ? FAMILY_PATH : INVITED_SIGNUP_PATH}` };
  const notes = [
    ...(member ? [] : ['Sign up with this email address. Your invite is waiting when you get in.']),
    'Don’t know who this is? Ignore this email and nothing happens.',
  ];
  const reason = 'You’re getting this because a HelloMaal member entered this address.';
  return {
    subject: heading,
    html: renderEmail({ preheader: 'You each choose what to share.', icon: 'mail', heading, body, button, notes, reason }),
    text: textVersion([`${heading}.`, body, '', `${button.label}: ${button.url}`, '', ...notes, '', reason]),
  };
}

/** True when the email went. The invite stands either way, and the sender is told. */
async function sendFamilyInvite({ from, to }) {
  try {
    if (!perSender.allow(from.email) || !perRecipient.allow(to)) return false;
    const user = await users.findUserByEmail(canonicalEmail(to)) || await users.findUserByEmail(to);
    const sent = await email.sendEmail({ to, ...familyInviteEmail({ from: from.name, member: !!(user && user.email_verified) }) });
    return !!sent;
  } catch (error) {
    console.error('[family-invite] email failed:', safeError(error));
    return false;
  }
}

module.exports = { familyInviteEmail, sendFamilyInvite, senderName };
