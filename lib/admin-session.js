'use strict';
// The admin sign-in, kept apart from a member's session: it starts in a fresh
// session (no fixation), belongs to one Cloudflare Access person, and ends
// after 15 minutes without use or 8 hours in total, whichever is first.

const IDLE_MS = 15 * 60 * 1000;
const MAX_MS = 8 * 60 * 60 * 1000;

const person = (req) => req.adminAccessEmail || null;

/** Start an admin session. Calls back once it is saved. */
function startAdminSession(req, done, now = Date.now()) {
  req.session.regenerate((err) => {
    if (err) return done(err);
    req.session.admin = { email: person(req), startedAt: now, seenAt: now };
    req.session.cookie.maxAge = MAX_MS;
    return req.session.save(done);
  });
}

/** True when this request has a live admin session. Marks it as used. */
function hasAdminSession(req, now = Date.now()) {
  const admin = req.session && req.session.admin;
  if (!admin) return false;
  const live = admin.email === person(req)
    && now - admin.startedAt < MAX_MS
    && now - admin.seenAt < IDLE_MS;
  if (!live) {
    delete req.session.admin;
    return false;
  }
  admin.seenAt = now;
  return true;
}

module.exports = { IDLE_MS, MAX_MS, startAdminSession, hasAdminSession };
