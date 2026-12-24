'use strict';
// lib/forecast-summary.js — the Forecast "Summary" card.
//
// The engine summary is built here from engine numbers only. The optional AI
// rewording (routes/forecast.js → advisor.complete) is accepted ONLY when
// every number in it appears in the engine facts and it carries no advice
// wording; otherwise the engine summary is shown. Pure, no I/O.

const aud = (v) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-AU')}`;

/** Which dollars the projection's figures are in ("Show in today's dollars"). */
const dollarsOf = (p) => (p.realDollars === false ? 'future dollars' : "today's dollars");
// Spending and Age Pension amounts are always quoted in today's dollars.
const todayNote = (p) => (p.realDollars === false ? " in today's dollars" : '');

/** Plain facts (one per line) the summary may use. */
function summaryFacts(p) {
  const s = p.summary;
  const facts = [
    `Current net worth: ${aud(p.current.netWorth)}.`,
    `Projected net worth at age ${p.future.age}: ${aud(p.future.netWorth)} (${dollarsOf(p)}).`,
  ];
  if (s.retirementAge != null && s.netWorthAtRetirement != null) facts.push(`Net worth at retirement age ${s.retirementAge}: ${aud(s.netWorthAtRetirement)}.`);
  if (s.retirementAge != null) facts.push(`Planned retirement spending: ${aud(s.retirementSpendMonthly)} a month${todayNote(p)}.`);
  facts.push(`Peak net worth: ${aud(s.peakNetWorth)} at age ${s.peakAge}.`);
  if (s.agePensionStartAge != null) facts.push(`Age Pension starts at ${s.agePensionStartAge}: about ${aud(s.agePensionFortnightly)} a fortnight${todayNote(p)}.`);
  else facts.push('No Age Pension is paid in this projection.');
  if (s.depletionAge != null) facts.push(`Cash, investments and accessible super run out at age ${s.depletionAge}.`);
  else facts.push(`Savings last to age ${s.lifeExpectancy} on expected returns.`);
  if (s.successProbability != null) facts.push(`Savings last to age ${s.lifeExpectancy} in ${s.successProbability}% of simulated markets.`);
  return facts;
}

/** Two-sentence summary from engine numbers. */
function engineSummary(p) {
  const s = p.summary;
  const parts = [];
  if (s.retirementAge != null && s.netWorthAtRetirement != null && s.retirementAge > s.age) {
    const dir = s.netWorthAtRetirement >= p.current.netWorth ? 'grow' : 'fall';
    parts.push(`Your net worth is projected to ${dir} from ${aud(p.current.netWorth)} today to ${aud(s.netWorthAtRetirement)} when you retire at ${s.retirementAge}, and to be ${aud(p.future.netWorth)} at age ${p.future.age} in ${dollarsOf(p)}.`);
  } else {
    parts.push(`Your net worth is projected to move from ${aud(p.current.netWorth)} today to ${aud(p.future.netWorth)} at age ${p.future.age} in ${dollarsOf(p)}.`);
  }
  if (s.depletionAge != null) parts.push(`Your cash, investments and any super you can access run out at age ${s.depletionAge}.`);
  else if (s.agePensionStartAge != null) parts.push(`The Age Pension adds about ${aud(s.agePensionFortnightly)} a fortnight from ${s.agePensionStartAge}${todayNote(p)}.`);
  if (s.successProbability != null) parts.push(`Your savings last to ${s.lifeExpectancy} in ${s.successProbability}% of simulated markets.`);
  return parts.join(' ');
}

const ADVICE = /\b(you should|we recommend|i recommend|recommend(ed|s)?|must|consider (buying|investing|switching)|buy|sell|invest in|switch to|open an?|take out)\b/i;

function numbersIn(text) {
  return (String(text).match(/-?\d[\d,]*(\.\d+)?/g) || []).map((t) => Number(t.replace(/,/g, ''))).filter(Number.isFinite);
}

/** True when an AI rewording only uses engine numbers and has no advice wording. */
function acceptAiSummary(text, p) {
  if (typeof text !== 'string') return false;
  const t = text.trim();
  if (!t || t.length > 600 || ADVICE.test(t)) return false;
  const allowed = new Set(numbersIn(summaryFacts(p).join(' ')).map((v) => Math.abs(v)));
  return numbersIn(t).every((v) => allowed.has(Math.abs(v)));
}

/** Messages for the gateway: reword the facts, add nothing. */
function summaryPrompt(p) {
  return [
    {
      role: 'system',
      content: 'You write a two-sentence plain-English summary of an Australian retirement projection for the HelloMaal app. '
        + 'Use ONLY the facts given; never add, round differently or invent numbers. Use Australian English. '
        + 'Education only: describe what the projection shows; never recommend actions or financial products.',
    },
    { role: 'user', content: `Facts:\n${summaryFacts(p).join('\n')}\n\nWrite the summary.` },
  ];
}

/** Projection plus its engine summary text (what the API returns). */
function withSummary(p) {
  return { ...p, summaryText: engineSummary(p) };
}

module.exports = { summaryFacts, engineSummary, acceptAiSummary, summaryPrompt, withSummary };
