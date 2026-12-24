'use strict';
// Refuses a request from a tab that belongs to another member.
//
// Tabs share one sign-in, so a tab opened as one member would load and save as
// whoever signed in since. The app names the member each tab was opened for: in
// a header, or as hm_member on the checkout form and the bank-connect link. This only ever refuses a
// request; the session alone decides whose data is used.
// The browser half is client/src/lib/account-guard.mjs.

const MEMBER_HEADER = 'X-HM-Member';
const CHANGED_HEADER = 'X-HM-Account-Changed';
const FIELD = 'hm_member';

module.exports = function refuseOtherMembersTab(req, res, next) {
  const current = req.session && req.session.userId;
  if (!current) return next(); // signed out: each route answers for itself
  const field = req.method === 'GET' ? req.query[FIELD] : req.is('urlencoded') && req.body ? req.body[FIELD] : undefined;
  const fromPage = typeof field === 'string' && field !== '';
  const claimed = req.get(MEMBER_HEADER) || (fromPage ? field : '');
  if (!claimed || claimed === String(current)) return next();
  res.set('Cache-Control', 'no-store');
  if (fromPage) return res.redirect(303, '/login');
  res.set(CHANGED_HEADER, '1');
  return res.status(409).json({ error: 'You’ve switched accounts in this browser. Reload the page to continue.', code: 'account_changed' });
};
module.exports.MEMBER_HEADER = MEMBER_HEADER;
module.exports.CHANGED_HEADER = CHANGED_HEADER;
module.exports.FIELD = FIELD;
