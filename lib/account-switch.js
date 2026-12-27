'use strict';
// Refuses a request from a tab that belongs to another member.
//
// Tabs share one sign-in, so a tab opened as one member would load and save as
// whoever signed in since. The app names the member each tab was opened for: in
// a header, or as hm_member on the checkout form and the bank-connect link. This only ever refuses a
// request; the session alone decides whose data is used.
//
// The iPhone app puts hm_member on the pages it opens here, because the browser can be logged in
// as someone else. Those pages ask for the app's account instead, and come back once it is logged in.
// The browser half is client/src/lib/account-guard.mjs.

const MEMBER_HEADER = 'X-HM-Member';
const CHANGED_HEADER = 'X-HM-Account-Changed';
const FIELD = 'hm_member';
const { loginPath, safeRedirectPath } = require('./auth-tokens');
const { toPublic } = require('./app-urls');

/** The member an address on this site was opened for, or null. */
function memberIn(path) {
  if (!path) return null;
  try { return new URL(path, 'http://localhost').searchParams.get(FIELD) || null; } catch { return null; }
}

/** The same address without the member, as the browser should show it. */
function withoutMember(path, sections) {
  const url = new URL(path, 'http://localhost');
  url.searchParams.delete(FIELD);
  const clean = url.pathname + url.search;
  return safeRedirectPath((sections && toPublic(clean, sections)) || clean);
}

module.exports = function refuseOtherMembersTab(req, res, next) {
  const current = req.session && req.session.userId;
  if (!current) return next(); // signed out: each route answers for itself
  const field = req.method === 'GET' ? req.query[FIELD] : req.is('urlencoded') && req.body ? req.body[FIELD] : undefined;
  const fromPage = typeof field === 'string' && field !== '';
  const claimed = req.get(MEMBER_HEADER) || (fromPage ? field : '');
  const isAppPage = fromPage && req.method === 'GET' && /^\/app(\/|$)/.test(req.path);
  if (isAppPage) {
    res.set('Cache-Control', 'no-store');
    return res.redirect(303, claimed === String(current) ? withoutMember(req.url, res.locals.appSections) : loginPath(req.url));
  }
  if (!claimed || claimed === String(current)) return next();
  res.set('Cache-Control', 'no-store');
  if (fromPage) return res.redirect(303, '/login');
  res.set(CHANGED_HEADER, '1');
  return res.status(409).json({ error: 'You’ve switched accounts in this browser. Reload the page to continue.', code: 'account_changed' });
};
module.exports.MEMBER_HEADER = MEMBER_HEADER;
module.exports.CHANGED_HEADER = CHANGED_HEADER;
module.exports.FIELD = FIELD;
module.exports.memberIn = memberIn;
