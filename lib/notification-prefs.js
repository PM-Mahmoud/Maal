'use strict';
// lib/notification-prefs.js — Settings › Notifications (Figma page 33,
// drawer 491:1980). PURE: which preference keys exist, their defaults, and
// how a saved users.notification_prefs JSONB reads back.
//
// Only emails HelloMaal really sends get a switch (no claims about unbuilt
// alerts): the email channel itself, the daily portfolio summary and the
// membership renewal reminder. The other topics in the design show "Soon" in
// the drawer until their emails exist. Essential emails (log-in codes,
// security, receipts, renewals, payment problems) are always on and have no key.
// Covered by test/notification-prefs.test.js.

// key → default when the member has never touched it.
const DEFAULTS = Object.freeze({
  email_enabled: true,      // "How we reach you › Email": off = no optional emails at all
  daily_digest: false,      // daily portfolio summary (opt-in, services/digest.js)
  renewal_reminder: false,  // "Remind me 30 days before my membership renews" (cancel flow step 1)
});

// Older keys some clients still post (radar alerts were retired). Accepted so
// an old tab can't error, never shown.
const LEGACY_KEYS = Object.freeze(['radar_email', 'portfolio_summary', 'market_alerts', 'research_reports', 'spending_alerts', 'score_changes', 'product_updates']);

const KEYS = Object.freeze([...Object.keys(DEFAULTS), ...LEGACY_KEYS]);

function isPrefKey(key) {
  return KEYS.includes(String(key));
}

/** Saved JSONB (or null) → every known key with a boolean, defaults filled in. */
function readPrefs(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const out = {};
  for (const [k, d] of Object.entries(DEFAULTS)) out[k] = typeof s[k] === 'boolean' ? s[k] : d;
  return out;
}

/**
 * A bulk save from the drawer → { ok, prefs } with only known keys and real
 * booleans, or { ok: false, error } for anything else (unknown key, non-boolean).
 */
function validatePatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Nothing to save.' };
  const prefs = {};
  for (const [k, v] of Object.entries(body)) {
    if (!isPrefKey(k)) return { ok: false, error: 'Unknown preference.' };
    if (typeof v !== 'boolean') return { ok: false, error: 'Preferences must be on or off.' };
    prefs[k] = v;
  }
  if (!Object.keys(prefs).length) return { ok: false, error: 'Nothing to save.' };
  return { ok: true, prefs };
}

/** Optional (non-essential) email allowed for this key? Email off wins over every topic. */
function wantsEmail(saved, key) {
  const p = readPrefs(saved);
  return p.email_enabled === true && p[key] === true;
}

module.exports = { DEFAULTS, KEYS, isPrefKey, readPrefs, validatePatch, wantsEmail };
