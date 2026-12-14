'use strict';

const { createHash } = require('node:crypto');

const OTP_TTL = 10 * 60 * 1000;

// Use the salted bcrypt hash as a credential version without copying it into
// the session store. A password reset creates a new hash even for the same password.
function passwordVersion(user) {
  return createHash('sha256').update(user.password_hash).digest('hex');
}

function createTwoFactorApproval(user, expiresAt) {
  return { userId: user.id, passwordVersion: passwordVersion(user), expiresAt };
}

function hasTwoFactorApproval(approval, user) {
  return !!user?.password_hash && approval?.userId === user.id &&
    approval.expiresAt > Date.now() && approval.passwordVersion === passwordVersion(user);
}

module.exports = { OTP_TTL, createTwoFactorApproval, hasTwoFactorApproval };
