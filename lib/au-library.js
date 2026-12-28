'use strict';
// lib/au-library.js — pure helpers for the AU library (advisor plan step 3):
// which addresses may be fetched, turning an official page into plain text,
// splitting it into chunks, and finding follow-on links under a hub page.
// No network and no database here; services/au-library.js does the fetching.

const crypto = require('crypto');

// Only official Australian government sites. Every *.gov.au host qualifies;
// nothing else does, so a redirect or a link can never pull in a blog.
function isOfficialUrl(value) {
  let u;
  try { u = new URL(value); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  return host === 'gov.au' || host.endsWith('.gov.au');
}

// One stable key per address: host + path, without query, hash or trailing slash.
function normaliseUrl(value) {
  const u = new URL(value);
  u.hash = '';
  u.search = '';
  u.hostname = u.hostname.toLowerCase();
  let s = u.toString();
  if (s.endsWith('/') && u.pathname !== '/') s = s.slice(0, -1);
  return s;
}

function slugFor(value) {
  const u = new URL(normaliseUrl(value));
  const path = u.pathname.replace(/^\/+|\/+$/g, '').replace(/[^a-zA-Z0-9/_-]+/g, '-');
  return ('au-lib/' + u.hostname.replace(/^www\./, '') + (path ? '/' + path : '')).slice(0, 300);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', dollar: '$' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return Object.hasOwn(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
  });
}

function pageTitle(html) {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const t = h1 || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!t) return null;
  return decodeEntities(t[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().split(' | ')[0].slice(0, 200) || null;
}

// Main content as plain text: prefer <main>, drop scripts, navigation, headers,
// footers and forms, keep headings, list items and table cells on their own lines.
function htmlToText(html) {
  let s = String(html || '');
  const main = /<main[\s\S]*?<\/main>/i.exec(s) || /<article[\s\S]*?<\/article>/i.exec(s);
  if (main) s = main[0];
  s = s.replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|button|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(h[1-6])[^>]*>/gi, '\n\n## ')
    .replace(/<\/(h[1-6])>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/ul|\/ol|\/table|\/section)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s.split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

// The last "## " heading line that starts at or before `pos`.
function headingBefore(t, pos) {
  let at = t.lastIndexOf('\n## ', pos);
  at = at === -1 ? (t.startsWith('## ') ? 0 : -1) : at + 1;
  if (at === -1) return null;
  const end = t.indexOf('\n', at);
  return t.slice(at, end === -1 ? undefined : end).trim();
}

// Chunks of about `size` characters, broken at paragraph or line ends where
// possible, each carrying the heading it sits under so a chunk reads on its own.
function chunkText(text, { size = 1400, overlap = 150, min = 120 } = {}) {
  const out = [];
  const t = String(text || '');
  let start = 0;
  while (start < t.length) {
    let end = Math.min(start + size, t.length);
    if (end < t.length) {
      const para = t.lastIndexOf('\n', end);
      if (para > start + size * 0.5) end = para;
    }
    let piece = t.slice(start, end).trim();
    if (!piece.startsWith('## ')) {
      const heading = headingBefore(t, start);
      if (heading && heading.length < 160) piece = heading + '\n' + piece;
    }
    if (piece.length >= min) out.push(piece);
    if (end >= t.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return out;
}

function hashText(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

// Links on a hub page that sit under one of its allowed path prefixes on the
// same host. Used to discover the pages under a section index.
function linksUnder(html, baseUrl, prefixes) {
  const base = new URL(baseUrl);
  const found = new Set();
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    let u;
    try { u = new URL(decodeEntities(m[1]), base); } catch { continue; }
    if (u.hostname !== base.hostname || !isOfficialUrl(u.toString())) continue;
    if (!prefixes.some((p) => u.pathname.startsWith(p))) continue;
    if (/\.(pdf|docx?|xlsx?|zip|png|jpe?g|gif|svg)$/i.test(u.pathname)) continue;
    found.add(normaliseUrl(u.toString()));
  }
  found.delete(normaliseUrl(baseUrl));
  return [...found];
}

module.exports = { isOfficialUrl, normaliseUrl, slugFor, pageTitle, htmlToText, chunkText, hashText, linksUnder, decodeEntities };
