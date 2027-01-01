'use strict';
// services/waitlist-access.js — the one place every account-creation path asks
// "may this email sign up right now?" (routes/auth.js password + email-code,
// routes/oauth.js Google, routes/api.js JSON signup). Rules live in
// lib/waitlist-gate.js; this just joins them to the waitlist table.

const { safeError } = require('../lib/safe-log');
const gate = require('../lib/waitlist-gate');
const waitlistDb = require('../db/waitlist');
const users = require('../db/users');
const referrals = require('./referrals');
const referralDb = require('../db/referrals');
const collaborationDb = require('../db/collaboration');

const NOT_INVITED_MESSAGE =
  'We’re letting people in from a waitlist for now, and this email hasn’t been invited yet. Join the waitlist and we’ll email you when your spot opens.';

// Matches across address forms (e.g. Gmail dots), see lib/waitlist-gate.js.
async function findEntry(email) {
  const canonical = gate.canonicalEmail(email);
  if (!canonical) return null;
  const rows = await waitlistDb.listByDomains(gate.candidateDomains(canonical));
  return gate.matchEntry(rows, canonical);
}

// `referralCode` (from the session after a friend's /r/<code> link) acts as an
// invite: a valid, not-used-up code that isn't the person's own lets them in
// even while the waitlist gate is on (services/referrals.js validInvite).
async function signupAccess(email, referralCode) {
  if (!gate.isGateOn() || gate.canCreateAccount(await findEntry(email))) return { referral: null };
  // A partner's invite lets that one address in too.
  try {
    if (await collaborationDb.hasPendingInvite(email)) return { referral: null };
  } catch (e) {
    console.error('[waitlist] family invite check failed:', safeError(e));
  }
  if (!referralCode) return null;
  try {
    const referral = await referrals.validInvite(referralCode, email);
    return referral ? { referral } : null;
  } catch (e) {
    console.error('[waitlist] referral invite check failed:', safeError(e));
    return null;
  }
}

async function createSignupUser(req, account, access) {
  if (access.referral) {
    const user = await referralDb.createReferredUser(access.referral, account);
    if (user) delete req.session.referralCode;
    return user;
  }
  const user = await users.createUser(account);
  await referrals.onSignup(req, user);
  return user;
}

// Best-effort: flip the waitlist row to 'joined' once the account exists.
async function recordJoined(email) {
  try {
    const entry = await findEntry(email);
    if (entry) await waitlistDb.markJoinedById(entry.id);
  } catch (e) {
    console.error('[waitlist] markJoined failed:', safeError(e));
  }
}

module.exports = { signupAccess, createSignupUser, recordJoined, NOT_INVITED_MESSAGE };
