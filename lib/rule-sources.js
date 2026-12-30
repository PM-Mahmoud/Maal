'use strict';

// "Based on" chips for reviewed rules (HEL-335).
//
// Reviewed rules (shared/au-constants.json `reviewedRules`) reach the advisor
// through buildConstantsPrompt(), but the answer's source chips came only from
// library retrieval. So when a rule answered the question, the member saw
// pages that didn't back the answer. This module matches rules to the
// member's question by the `keywords` stored on each rule (never by model
// output, so a chip can't be invented) and turns each match into a chip for
// the rule's official page.
//
// Keywords: each entry matches when every "+"-separated part appears in the
// question, case-insensitively, starting at a word boundary ("redundan"
// matches "redundancy" and "redundant"; "pension+overseas" needs both).
// A rule's chip is its `chipUrl` (which must also appear in its `source`), or
// else the first https:// address in its `source`. A rule whose source has no
// address (an Act name only) gives no chip.

const { getConstants } = require('./au-constants');

const MAX_CHIPS = 3;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function partMatches(text, part) {
  const p = part.trim().toLowerCase();
  if (!p) return false;
  return new RegExp('(^|[^a-z0-9])' + escapeRe(p)).test(text);
}

function ruleMatches(rule, question) {
  const keywords = Array.isArray(rule && rule.keywords) ? rule.keywords : [];
  if (!keywords.length) return false;
  // Phones type curly apostrophes; keywords use straight ones.
  const text = String(question || '').toLowerCase().replace(/[‘’`]/g, "'");
  return keywords.some((k) => String(k).split('+').every((part) => partMatches(text, part)));
}

// The "label address" pairs in a rule's free-text source, in order. Sources
// read "Publisher: Page name https://...; Next source https://...".
function sourceLinks(source) {
  const out = [];
  for (const seg of String(source || '').split(';')) {
    const m = seg.match(/https:\/\/\S+/);
    if (!m) continue;
    const url = m[0].replace(/[),.]+$/, '');
    let label = seg.slice(0, m.index).trim().replace(/[\s:,–-]+$/, '');
    if (!label) {
      try { label = new URL(url).hostname.replace(/^www\./, ''); } catch { continue; }
    }
    out.push({ label, url });
  }
  return out;
}

// The chip for one rule, or null when its source has no address.
function ruleChip(rule) {
  const links = sourceLinks(rule && rule.source);
  if (!links.length) return null;
  if (rule.chipUrl) {
    const chosen = links.find((l) => l.url === rule.chipUrl);
    if (chosen) return chosen;
  }
  return links[0];
}

// Chips for the reviewed rules that match a question, in rule order.
function ruleSources(question, date) {
  const rules = getConstants(date).reviewedRules;
  if (!Array.isArray(rules) || !question) return [];
  const out = [];
  for (const r of rules) {
    if (!ruleMatches(r, question)) continue;
    const chip = ruleChip(r);
    if (chip) out.push(chip);
  }
  return out;
}

// Rule chips first, then any other chips the answer drew on, one per
// address, at most `max` in all.
function mergeSources(ruleChips, otherChips, max = MAX_CHIPS) {
  const out = [];
  const seen = new Set();
  for (const s of [].concat(ruleChips || [], otherChips || [])) {
    if (!s || !s.url || seen.has(s.url)) continue;
    seen.add(s.url);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// The library chips whose page the reply names in its own words. The advisor is
// told to name an official page when it uses a fact from one, so a page it does
// not name was only near the question (HEL-423). A title of one or two words
// ("Age Pension") is also ordinary text, so it counts only as "page on …".
function namedIn(chips, reply) {
  const plain = (v) => String(v || '').toLowerCase().replace(/[‘’`]/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();
  const text = ` ${plain(reply)} `;
  return (chips || []).filter((c) => {
    const label = String((c && c.label) || '');
    const title = plain(label.slice(label.indexOf(': ') + 1));
    if (title.split(' ').length >= 3) return text.includes(` ${title} `);
    return !!title && ['on', 'on the', 'about', 'about the'].some((link) => text.includes(` page ${link} ${title} `));
  });
}

module.exports = { ruleSources, namedIn, mergeSources, ruleMatches, sourceLinks, ruleChip, MAX_CHIPS };
