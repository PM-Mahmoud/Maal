'use strict';
// "Your password was changed": the email and the inbox entry that follow a
// change to how a member logs in (Settings › Notifications › Essential, always
// on). Never throws: the change is already saved, so a mail or database fault
// here must not be reported as a failed change.
const { safeError } = require('../lib/safe-log');
const { passwordChangedEmail, twoFactorChangedEmail } = require('./auth-emails');

const NOTICES = {
  password_changed: {
    email: () => passwordChangedEmail(),
    title: 'Your password was changed',
    body: 'If this wasn’t you, reset your password straight away.',
  },
  two_factor_enabled: {
    email: () => twoFactorChangedEmail({ enabled: true }),
    title: 'Two-step verification is on',
    body: 'We’ll email you a code each time you log in with your password.',
  },
  two_factor_disabled: {
    email: () => twoFactorChangedEmail({ enabled: false }),
    title: 'Two-step verification is off',
    body: 'If this wasn’t you, reset your password straight away.',
  },
};

/** Resolves once the inbox entry is written. The email goes out on its own, so a slow provider can't hold up the page. */
async function sendSecurityNotice(change, { userId, email }, {
  sendEmail = (...a) => require('./email').sendEmail(...a),
  createNotification = (...a) => require('../db/extensibility').createNotification(...a),
} = {}) {
  const notice = NOTICES[change];
  if (email) {
    Promise.resolve().then(() => sendEmail({ to: email, ...notice.email() }))
      .catch((e) => console.error('[security-notice] email failed:', safeError(e)));
  }
  try {
    await createNotification(userId, 'security', notice.title, notice.body, { link: '/app/settings/security' });
  } catch (e) { console.error('[security-notice] inbox entry failed:', safeError(e)); }
}

module.exports = { sendSecurityNotice };
