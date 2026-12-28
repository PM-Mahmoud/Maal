'use strict';
// Per-recipient send cap for public (unauthenticated) endpoints that email an
// address the caller typed. Stops the mail account being used to spam one
// third-party inbox even from many IPs. In-memory per process: a restart or a
// second instance only loosens the cap, never blocks a real user.

const { canonicalEmail } = require('./waitlist-gate');

const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX = 2;
const MAX_TRACKED = 20000;

function createRecipientThrottle({ windowMs = DEFAULT_WINDOW_MS, max = DEFAULT_MAX, now = Date.now } = {}) {
  const sends = new Map(); // canonical email -> [timestamps]
  return {
    // Returns true (and records the send) when the address is under its cap.
    allow(email) {
      const key = canonicalEmail(email);
      if (!key) return false;
      const t = now();
      const recent = (sends.get(key) || []).filter((ts) => t - ts < windowMs);
      if (recent.length >= max) { sends.set(key, recent); return false; }
      recent.push(t);
      sends.delete(key); // refresh insertion order for eviction
      sends.set(key, recent);
      if (sends.size > MAX_TRACKED) sends.delete(sends.keys().next().value);
      return true;
    },
  };
}

module.exports = { createRecipientThrottle };
