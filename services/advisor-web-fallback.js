'use strict';
// services/advisor-web-fallback.js — the labelled web fallback for the chat
// advisor (advisor plan step 6). Used only when the AU library found no
// official page for the question AND the question is about something recent
// or changing (a new rule, a budget measure, "from 1 July"), or when the
// drafted answer says it can't confirm a rule or figure (HEL-396). Ordinary
// answers never wait for a search. The search is limited to official Australian government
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
  // HEL-396: study, work, tenancy, vehicle and court questions had no site to find.
  // A domain covers its subdomains, so nsw.gov.au includes Service NSW and the NSW courts.
  'studyassist.gov.au', 'education.gov.au', 'fairwork.gov.au', 'dewr.gov.au',
  'nsw.gov.au', 'vic.gov.au', 'qld.gov.au', 'sa.gov.au', 'tas.gov.au', 'act.gov.au', 'nt.gov.au',
];
const TIMEOUT_MS = 6000;

// Words that mean the answer may depend on something newer than the library.
const RECENT = /\b(new(?! (?:zealand|south wales)\b)|newest|latest|recent(ly)?|just|announced?|announcement|budget|chang(e|es|ed|ing)|reform|proposed?|legislat\w*|passed|from 1 july|starting|start date|next (year|financial year)|this (year|financial year)|20(2[7-9]|3\d)(-\d\d)?|update[sd]?)\b/i;

function enabled(env = process.env) {
  return env.ADVISOR_WEB_FALLBACK !== 'off' && grounding.hasGrounding();
}

/** Whether to search: no official library page matched, and the question is about something recent. */
function shouldSearch(question, hasOfficialPage, env = process.env) {
  if (!enabled(env)) return false;
  if (hasOfficialPage) return false;
  return RECENT.test(String(question || ''));
}

// A draft that says it lacks the rule or figure the question is about: "I can't
// confirm whether…", "I don't have the 2027 contribution", "the rate isn't in
// my current figures". Read one sentence at a time, and only in the first
// person, so "a landlord you can't verify" doesn't count.
const CANT = "\\bi(?: (?:still |currently |also )?(?:can['’]?t|cannot|couldn['’]?t)|(?: am|['’]m) (?:unable|not able) to) (?:\\w+ly )?";
const RULE_WORD = '\\b(?:figure|rate|amount|contribution|threshold|limit|test|rule|cap|fee|detail)s?\\b';
const GAP = new RegExp([
  CANT + '(?:confirm|verify|say for (?:sure|certain)|be (?:sure|certain)|(?:give|quote) (?:you )?(?:an?|the) (?:exact|precise|current|specific))\\b',
  "\\bi(?:['’]m| am) not (?:certain|sure) (?:whether|if|of|how)\\b",
  "\\bi (?:don['’]?t|do not) (?:have|know) (?:the|a|an|that|those|any|current|what the)\\b.{0,60}" + RULE_WORD,
  "\\b(?:isn['’]?t|aren['’]?t|is not|are not|not) in my (?:current |reviewed )?(?:figures|information|reference|key numbers|rules)\\b",
].join('|'), 'i');
// What is missing is the member's own data, which no public site can fill in:
// "confirm your balance", "a figure for your super". "Confirm whether your super
// counts" is about a rule, so whether, if and how end the match.
const OWN = "your (?:\\w+ )?(?:accounts?|balances?|net worth|spending|income|score|profile|app|investments?|transactions?|documents?|super|mortgage|loans?|debts?|hecs|help|charges?|goals?|holdings?|budget|portfolio|savings|details|(?:credit )?cards?)\\b";
const OWN_DATA = new RegExp(`\\b(?:confirm|verify|have|know|sure of|certain of|exact|current)(?: (?!(?:whether|if|how)\\b)\\w+){0,3} ${OWN}|\\b(?:figure|amount|value|detail|record|rate|limit)s? (?:for|of|on|in|about) ${OWN}|\\bHelloMaal\\b`, 'i');

/** True when a drafted answer says it can't confirm a rule or figure, as opposed to the member's own data. */
function admitsGap(draft) {
  const text = String(draft || '').slice(0, 8000)
    .split('```')[0] // widget and follow-up directives come after a fence
    .replace(/"[^"\n]{0,400}"|“[^”\n]{0,400}”/g, ' '); // words it suggests the member say
  return text.split(/[.!?]\s|\n/).some((s) => GAP.test(s) && !OWN_DATA.test(s));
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

// `wrap` marks the page text as data (lib/prompt-canary.js). It is required, so
// a caller can't put page text in a prompt unmarked by forgetting it.
function section(results, wrap) {
  if (!results.length) return '';
  return '\n\n--- LIVE SEARCH OF OFFICIAL SITES (not yet reviewed by HelloMaal) ---\n'
    + 'HelloMaal\'s reviewed figures and library did not settle this question, so these excerpts come from a live search of Australian government sites. '
    + 'Use them only for what they clearly say. If you rely on one, say it comes from a live search of that site (for example "a live search of ato.gov.au shows"), and say the member should check the page. '
    + 'The FY constants and the member\'s own data still win over anything here, and a proposed or announced change is not law until it passes. '
    + 'State and territory rules differ: use one only when the member named that state or it is the only place the question can be about, and say which state it applies to. If they named none, say the rule depends on the state and ask which one.\n\n'
    + wrap(excerpts(results))
    + '\n--- END LIVE SEARCH ---';
}

function sources(results) {
  return results.map((r) => ({ label: `Live search · ${r.host}: ${r.title}`, url: r.url }));
}

// Goes with the results when a draft had already said it couldn't confirm. Two
// long lines, because the prompt-leak guard needs two to recognise a leak.
const REDRAFT_NOTE = '\nYour first draft said you could not confirm part of this. Write the whole answer again. If the live search above settles that part, give the rule or figure first.\n'
  + 'If the live search does not settle it, keep saying plainly that you cannot confirm it and name the official site to check. Do not mention a first draft.';

// The instructions a second draft is given, without any page text, for the
// check that keeps instructions out of the streamed draft.
const REDRAFT_RULES = section([{ host: '', title: '', url: '', snippet: '' }], (text) => text) + REDRAFT_NOTE;

/** The results an answer names by site and relies on. An answer that still can't confirm relies on none. */
function usedIn(results, answer) {
  if (admitsGap(answer)) return [];
  const text = String(answer || '').toLowerCase();
  return results.filter((r) => new RegExp('(?:^|[^a-z0-9.-])(?:www\\.)?' + r.host.toLowerCase().replace(/\./g, '\\.') + '(?![a-z0-9-]|\\.[a-z0-9])').test(text));
}

module.exports = { admitsGap, usedIn, REDRAFT_NOTE, REDRAFT_RULES, shouldSearch, search, section, excerpts, sources, enabled, DOMAINS, RECENT };
