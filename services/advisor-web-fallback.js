'use strict';
// services/advisor-web-fallback.js — the labelled web fallback for the chat
// advisor (advisor plan step 6). Used only when the AU library found no
// official page for the question AND the question is about something recent
// or changing (a new rule, a budget measure, "from 1 July"), so ordinary
// answers stay fast. The search is limited to official Australian government
// sites, results are re-checked as https *.gov.au, and the prompt labels them
// as a live search that has not been reviewed, below the reviewed figures.
// Off when EXA_API_KEY is unset or ADVISOR_WEB_FALLBACK=off.

const grounding = require('./grounding');
const { isOfficialUrl } = require('../lib/au-library');

const DOMAINS = [
  'ato.gov.au', 'servicesaustralia.gov.au', 'moneysmart.gov.au', 'treasury.gov.au', 'budget.gov.au',
  'apra.gov.au', 'asic.gov.au', 'dss.gov.au', 'legislation.gov.au', 'rba.gov.au', 'privatehealth.gov.au',
  'health.gov.au', 'housingaustralia.gov.au', 'revenue.nsw.gov.au', 'sro.vic.gov.au', 'qro.qld.gov.au',
  'wa.gov.au', 'revenuesa.sa.gov.au', 'sro.tas.gov.au', 'revenue.act.gov.au', 'treasury.nt.gov.au',
];
const TIMEOUT_MS = 6000;

// Words that mean the answer may depend on something newer than the library.
const RECENT = /\b(new|newest|latest|recent(ly)?|just|announced?|announcement|budget|chang(e|es|ed|ing)|reform|proposed?|legislat\w*|passed|from 1 july|starting|start date|next (year|financial year)|this (year|financial year)|20(2[7-9]|3\d)(-\d\d)?|update[sd]?)\b/i;

function enabled(env = process.env) {
  return env.ADVISOR_WEB_FALLBACK !== 'off' && grounding.hasGrounding();
}

/** Whether to search: no official library page matched, and the question is about something recent. */
function shouldSearch(question, hasOfficialPage, env = process.env) {
  if (!enabled(env)) return false;
  if (hasOfficialPage) return false;
  return RECENT.test(String(question || ''));
}

/** Search official sites. Returns [{ title, url, host, snippet }] (https *.gov.au only, at most 3). */
async function search(question, { exa = grounding.exaSearch } = {}) {
  const results = await exa(`${String(question).slice(0, 300)} Australia`, {
    numResults: 5, includeDomains: DOMAINS, maxAgeHours: 24 * 7, timeoutMs: TIMEOUT_MS,
  });
  const out = [];
  for (const r of results || []) {
    if (!r || !isOfficialUrl(r.url)) continue;
    const snippet = Array.isArray(r.highlights) ? r.highlights.join(' … ') : String(r.text || '');
    if (!snippet.trim()) continue;
    out.push({ title: String(r.title || '').slice(0, 160) || r.url, url: r.url, host: new URL(r.url).hostname.replace(/^www\./, ''), snippet: snippet.slice(0, 1200) });
    if (out.length >= 3) break;
  }
  return out;
}

// The page text on its own, without the rules around it.
function excerpts(results) {
  return results.map((r) => `### ${r.host}: ${r.title} (${r.url})\n${r.snippet}`).join('\n\n');
}

function section(results) {
  if (!results.length) return '';
  return '\n\n--- LIVE SEARCH OF OFFICIAL SITES (not yet reviewed by HelloMaal) ---\n'
    + 'The HelloMaal AU library had no page for this question, so these excerpts come from a live search of Australian government sites. '
    + 'Use them only for what they clearly say. If you rely on one, say it comes from a live search of that site (for example "a live search of ato.gov.au shows"), and say the member should check the page. '
    + 'The FY constants and the member\'s own data still win over anything here, and a proposed or announced change is not law until it passes.\n\n'
    + excerpts(results)
    + '\n--- END LIVE SEARCH ---';
}

function sources(results) {
  return results.map((r) => ({ label: `Live search · ${r.host}: ${r.title}`, url: r.url }));
}

module.exports = { shouldSearch, search, section, excerpts, sources, enabled, DOMAINS, RECENT };
