'use strict';
// services/reset-link.js — emails a one-hour, single-use link to choose a new
// password (/reset-password). Used by "Forgot your password?" and by Settings
// for members who have never had one. Unknown addresses are ignored.

const { findUserByEmail, setResetToken } = require('../db/users');
const { generateResetToken } = require('../lib/auth-tokens');
const { sendEmail } = require('./email');
const { resetPasswordEmail } = require('./auth-emails');

const RESET_TOKEN_TTL = 3600 * 1000; // 1 hour

async function sendResetLink(email) {
  const user = await findUserByEmail(email);
  if (!user) return;
  const { token, hash } = generateResetToken();
  await setResetToken(user.id, hash, new Date(Date.now() + RESET_TOKEN_TTL));
  const url = `${process.env.BASE_URL || 'https://hellomaal.com'}/reset-password?token=${token}`;
  await sendEmail({ to: user.email, ...resetPasswordEmail({ url }) });
}

module.exports = { sendResetLink };
