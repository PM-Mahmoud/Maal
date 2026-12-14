'use strict';

const pool = require('../db/pool');

// Run before any route can trust userId. A login may still save its old
// snapshot after a reset, but that session cannot authorize another request.
module.exports = async function validateSessionCredentials(req, res, next) {
  if (!req.session?.userId) return next();
  try {
    const { rows: [user] } = await pool.query(
      `SELECT COALESCE(cv.version, 0) AS credential_version
         FROM users LEFT JOIN credential_versions cv ON cv.user_id = users.id
        WHERE users.id = $1`,
      [req.session.userId]
    );
    // Sessions issued before this code shipped are version zero. They remain
    // valid only until the account's first credential change under this code.
    if (user && user.credential_version === (req.session.credentialVersion ?? 0)) return next();
    req.session.regenerate(next);
  } catch (err) {
    next(err);
  }
};
