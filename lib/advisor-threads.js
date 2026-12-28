'use strict';
// lib/advisor-threads.js — pure validation helpers for advisor chat management
// (favourite / rename / delete / persisted messages). No I/O — deterministic-
// tested in test/advisor-threads.test.js.

const { citation } = require('./advisor-citations');

const DEFAULT_TITLE = 'New chat';
const TITLE_MAX = 80;
const CONTENT_MAX = 20000;
const META_MAX_BYTES = 32 * 1024; // server JSON body limit is 50kb
const MAX_MESSAGES_PER_APPEND = 2;   // one user turn + one advisor reply
const MAX_IMPORT_THREADS = 20;
const MAX_IMPORT_MESSAGES = 200;

/** Text PostgreSQL can store: no NUL, and no emoji cut in half by a length limit. */
function storable(s) {
  return String(s).replaceAll('\u0000', '').toWellFormed();
}

/** Collapse whitespace, strip control chars, cap length. Returns null when empty. */
function sanitizeTitle(raw) {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return s.length > TITLE_MAX ? s.slice(0, TITLE_MAX).trimEnd() : s;
}

/** A title derived from the first user message (first line, ≤ 60 chars, word boundary). */
function deriveTitle(firstMessage) {
  const s = sanitizeTitle(String(firstMessage || '').split('\n')[0]);
  if (!s) return DEFAULT_TITLE;
  if (s.length <= 60) return s;
  const cut = s.slice(0, 60);
  const sp = cut.lastIndexOf(' ');
  return (sp > 30 ? cut.slice(0, sp) : cut).trimEnd() + '…';
}

/** Title of a chat started from a card's sparkle: "Net worth insights". */
function insightTitle(label) {
  const s = sanitizeTitle(label);
  if (!s) return null;
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 48) + ' insights';
}

/** advisor_sessions.id is BIGSERIAL — accept only a positive integer string/number. */
function parseThreadId(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!/^[1-9]\d{0,17}$/.test(s)) return null;
  return s;
}

function parseFavourite(raw) {
  if (raw === true || raw === 'true' || raw === 1) return true;
  if (raw === false || raw === 'false' || raw === 0) return false;
  return null;
}

/**
 * Keep only the known rich parts of an advisor reply, bounded in size.
 * Widgets are persisted as returned by the server (their data was filled
 * server-side from the user's own records); follow-ups/citations are strings.
 */
function sanitizeMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  if (Array.isArray(raw.widgets) && raw.widgets.length) {
    out.widgets = raw.widgets
      .filter((w) => w && typeof w === 'object' && typeof w.type === 'string' && typeof w.source === 'string')
      .slice(0, 6);
  }
  if (Array.isArray(raw.followUps) && raw.followUps.length) {
    out.followUps = raw.followUps.filter((q) => typeof q === 'string' && q.trim()).map((q) => q.slice(0, 200)).slice(0, 6);
  }
  if (Array.isArray(raw.citations) && raw.citations.length) {
    out.citations = raw.citations
      .map(citation)
      .filter(Boolean)
      .slice(0, 10);
  }
  for (const k of Object.keys(out)) if (!out[k].length) delete out[k];
  if (!Object.keys(out).length) return null;
  if (Buffer.byteLength(JSON.stringify(out), 'utf8') > META_MAX_BYTES) {
    delete out.widgets; // drop the heavy part rather than reject the turn
    if (!Object.keys(out).length) return null;
  }
  return JSON.parse(JSON.stringify(out, (_key, v) => (typeof v === 'string' ? storable(v) : v)));
}

const CONTEXT_FIELD_MAX = { label: 40, value: 40, note: 80 };

/**
 * A question asked from a card's sparkle ("Ask HelloMaal about net worth")
 * carries a small context card: { label, value, note }, all short strings
 * taken from the member's own screen. Anything else is dropped.
 */
function sanitizeUserMeta(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const c = raw.context;
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null;
  const context = {};
  for (const [k, max] of Object.entries(CONTEXT_FIELD_MAX)) {
    if (typeof c[k] !== 'string') continue;
    // eslint-disable-next-line no-control-regex
    const v = storable(c[k].replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max));
    if (v) context[k] = v;
  }
  return context.label ? { context } : null;
}

/** Validate a batch of messages to append. Returns { messages } or { error }. */
function validateMessages(raw, max = MAX_MESSAGES_PER_APPEND) {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'messages required' };
  if (raw.length > max) return { error: `at most ${max} messages per request` };
  const messages = [];
  for (const m of raw) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return { error: 'invalid role' };
    if (typeof m.content !== 'string' || !storable(m.content).trim()) return { error: 'content required' };
    messages.push({
      role: m.role,
      content: storable(m.content.slice(0, CONTENT_MAX)),
      meta: m.role === 'assistant' ? sanitizeMeta(m.meta) : sanitizeUserMeta(m.meta),
    });
  }
  return { messages };
}

/** A null rating removes the current vote. Notes are optional. */
function validateFeedback(raw) {
  if (!raw || ![null, 'up', 'down'].includes(raw.rating)) {
    return { error: 'rating must be up, down or null' };
  }
  const note = raw.note;
  if (note != null && (typeof note !== 'string' || note.includes('\u0000') || note.length > 1000)) {
    return { error: 'note must be a text value up to 1000 characters' };
  }
  return { rating: raw.rating, note: note?.trim() || null };
}

/** Shape a DB row for the client. */
function toThread(row) {
  return {
    id: String(row.id),
    title: row.title || DEFAULT_TITLE,
    is_favourite: !!row.is_favourite,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  DEFAULT_TITLE, TITLE_MAX, CONTENT_MAX, MAX_IMPORT_THREADS, MAX_IMPORT_MESSAGES,
  storable, sanitizeTitle, deriveTitle, insightTitle, parseThreadId, parseFavourite, sanitizeMeta, sanitizeUserMeta, validateMessages, validateFeedback, toThread,
};
