'use strict';

const { getCredentialVersion } = require('../db/users');

// Run before any route can trust userId. A login may still save its old
// snapshot after a reset, but that session cannot authorize another request.
module.exports = async function validateSessionCredentials(req, res, next) {
  if (!req.session?.userId) return next();
  try {
    const version = await getCredentialVersion(req.session.userId);
    // Sessions issued before this code shipped are version zero. They remain
    // valid only until the account's first credential change under this code.
    if (version != null && version === (req.session.credentialVersion ?? 0)) return next();
    req.session.regenerate(next);
  } catch (err) {
    next(err);
  }
};
