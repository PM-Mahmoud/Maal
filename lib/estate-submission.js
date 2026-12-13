'use strict';
// lib/estate-submission.js — pure status model for the will provider hand-off.
//
// draft → submitted → in_review → (changes_requested → submitted …) → ready_to_sign → signed.
// Covered by test/estate-submission.test.js.

const crypto = require('crypto');

const STATUSES = Object.freeze(['draft', 'submitted', 'in_review', 'changes_requested', 'ready_to_sign', 'signed']);

const STATUS_COPY = Object.freeze({
  draft: {
    label: 'Draft',
    title: 'Your draft will is ready to send',
    next: 'Check your draft, give consent and send it to our will provider for review.',
  },
  submitted: {
    label: 'Submitted',
    title: 'Sent to our will provider',
    next: 'Our licensed will provider has your draft. They usually start reviewing within one business day.',
  },
  in_review: {
    label: 'In review',
    title: 'Your will is being reviewed',
    next: 'A licensed will provider is checking your draft against the law in your state. We will let you know if they need anything.',
  },
  changes_requested: {
    label: 'Changes requested',
    title: 'Our will provider needs a change',
    next: 'Read the note below, update your answers and send your draft again.',
  },
  ready_to_sign: {
    label: 'Ready to sign',
    title: 'Your will is ready to sign',
    next: 'Download your will, sign it in front of two witnesses, then upload a copy of the signed will.',
  },
  signed: {
    label: 'Signed',
    title: 'Your signed will is stored',
    next: 'Keep the original somewhere safe and tell your executor where it is. A copy is in your Vault.',
  },
});

// Allowed moves. A resubmission after changes_requested goes back to submitted.
const TRANSITIONS = Object.freeze({
  draft: ['submitted'],
  submitted: ['in_review', 'changes_requested', 'ready_to_sign'],
  in_review: ['changes_requested', 'ready_to_sign'],
  changes_requested: ['submitted'],
  ready_to_sign: ['signed', 'changes_requested'],
  signed: [],
});

function isStatus(s) { return STATUSES.includes(s); }

function canTransition(from, to) {
  return isStatus(from) && isStatus(to) && TRANSITIONS[from].includes(to);
}

/** Maps a provider's status vocabulary onto ours. Unknown values return null (ignored). */
function mapProviderStatus(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map = {
    received: 'submitted', submitted: 'submitted', queued: 'submitted',
    in_review: 'in_review', reviewing: 'in_review', under_review: 'in_review',
    changes_requested: 'changes_requested', needs_changes: 'changes_requested', action_required: 'changes_requested',
    ready_to_sign: 'ready_to_sign', approved: 'ready_to_sign', ready: 'ready_to_sign',
    signed: 'signed', executed: 'signed',
  };
  return map[s] || null;
}

/** Ordered timeline for the UI: each step done / current / upcoming. changes_requested is a detour. */
function timeline(status) {
  const main = ['draft', 'submitted', 'in_review', 'ready_to_sign', 'signed'];
  const at = status === 'changes_requested' ? main.indexOf('in_review') : main.indexOf(status);
  return main.map((key, i) => ({
    key,
    label: STATUS_COPY[key].label,
    state: i < at ? 'done' : i === at ? (status === 'changes_requested' ? 'attention' : 'current') : 'upcoming',
  }));
}

/**
 * Sandbox simulation (no provider configured): status moves on with time since submission,
 * so preview and local runs exercise the whole flow. Never reaches signed: the user's
 * upload does that.
 */
function sandboxStatusFor(submittedAt, now = Date.now()) {
  const t = new Date(submittedAt).getTime();
  if (!Number.isFinite(t)) return 'submitted';
  const mins = (now - t) / 60000;
  if (mins < 1) return 'submitted';
  if (mins < 3) return 'in_review';
  return 'ready_to_sign';
}

// ─── Webhook signatures ────────────────────────────────────────────────────
// Header: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`.
// The timestamp bounds replay to SIGNATURE_TOLERANCE_S either side of now.

const SIGNATURE_TOLERANCE_S = 300;

function signPayload(rawBody, secret, timestamp) {
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  const v1 = crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/** Returns { ok, reason }. Constant-time comparison; never throws. */
function verifySignature(rawBody, header, secret, nowS = Math.floor(Date.now() / 1000)) {
  if (!secret) return { ok: false, reason: 'no_secret' };
  if (!header || typeof header !== 'string') return { ok: false, reason: 'missing' };
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.trim().split('=')).filter((kv) => kv.length === 2));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !/^[0-9a-f]{64}$/i.test(parts.v1 || '')) return { ok: false, reason: 'malformed' };
  if (Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return { ok: false, reason: 'stale' };
  const expected = signPayload(rawBody, secret, t).split('v1=')[1];
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(parts.v1, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, reason: 'mismatch' };
  return { ok: true, reason: null };
}

/**
 * Replay guard for signed webhooks: a signature is accepted once. Combined with the
 * timestamp tolerance this closes replay of a captured delivery (outside the window it is
 * stale; inside it the signature is already seen). In-memory per process: a second instance
 * or a restart only widens the window to SIGNATURE_TOLERANCE_S, never beyond it.
 */
function createReplayGuard({ ttlS = SIGNATURE_TOLERANCE_S * 2, max = 5000 } = {}) {
  const seen = new Map(); // v1 signature -> expiry (unix s)
  return {
    // Returns true the first time a header's signature is seen, false on a repeat.
    firstSeen(header, nowS = Math.floor(Date.now() / 1000)) {
      const m = /v1=([0-9a-f]{64})/i.exec(String(header || ''));
      if (!m) return false;
      const key = m[1].toLowerCase();
      for (const [k, exp] of seen) { if (exp <= nowS) seen.delete(k); else break; }
      if (seen.has(key)) return false;
      seen.set(key, nowS + ttlS);
      if (seen.size > max) seen.delete(seen.keys().next().value);
      return true;
    },
  };
}

module.exports = {
  createReplayGuard,
  STATUSES, STATUS_COPY, TRANSITIONS, SIGNATURE_TOLERANCE_S,
  isStatus, canTransition, mapProviderStatus, timeline, sandboxStatusFor, signPayload, verifySignature,
};
