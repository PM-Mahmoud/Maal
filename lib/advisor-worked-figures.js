'use strict';
// Sums the app works out itself and hands to the advisor with the question
// (HEL-424). The compensation rule gave the method and an example, and answers
// still said 148, 64 and 56 weeks for $200,000 instead of 74. So when a message
// asks about a compensation payout and a Centrelink payment, and names an
// amount, the weeks are worked out here and the model only has to repeat them.

const { getConstants } = require('./au-constants');
const { ruleMatches } = require('./rule-sources');

const RULE = 'Compensation payouts and Centrelink';
const MAX_AMOUNTS = 3;
const MIN_LUMP_SUM = 1000;

// Whole weeks a settlement that includes lost earnings stops payments: half the
// lump sum over the weekly income at which a single pension stops, part weeks
// dropped (DSS Social Security Guide 4.13.2.30 and 4.13.2.60).
function preclusionWeeks(lumpSum, cutOutPerFortnight) {
  const sum = Number(lumpSum);
  const cutOut = Number(cutOutPerFortnight);
  if (!(sum > 0) || !(cutOut > 0)) return null;
  return Math.floor((sum / 2) / (cutOut / 2));
}

// "$200,000", "$200k", "$1.2 million", "$1.2m", "200 grand", "200,000 dollars".
function dollarAmounts(text) {
  const out = [];
  const re = /(\$\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(k|grand|thousand|m|mil|million)?\b(\s?dollars)?/gi;
  for (const [, sign, whole, fraction = '', unit = '', word] of String(text || '').matchAll(re)) {
    if (!sign && !word && !/^(?:k|grand|thousand|mil|million)$/i.test(unit)) continue;
    const scale = /^m/i.test(unit) ? 1e6 : unit ? 1e3 : 1;
    const amount = Math.round(Number(whole.replace(/,/g, '') + fraction) * scale);
    if (amount >= MIN_LUMP_SUM && !out.includes(amount)) out.push(amount);
  }
  return out.slice(0, MAX_AMOUNTS);
}

const dollars = (n) => '$' + n.toLocaleString('en-AU');

// Text for the end of the system prompt, or '' when there is nothing to work
// out. `questions` are the member's latest messages, newest last, so "what if it
// was $300,000?" is covered too.
function workedFigures(questions, date) {
  const asked = (questions || []).map((q) => String(q || ''));
  const set = getConstants(date);
  const rule = (set.reviewedRules || []).find((r) => r.topic === RULE);
  const limit = set.pensionIncomeCutOut;
  if (!rule || !limit || !ruleMatches(rule, asked.join('\n'))) return '';
  const today = date ? String(date).slice(0, 10) : new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  if (set.stale || today < limit.from || today > limit.until) return ''; // an old limit gives a wrong number of weeks
  const amounts = asked.slice().reverse().map(dollarAmounts).find((a) => a.length) || [];
  if (!amounts.length) return '';
  const lines = amounts.map((a) => `- Lump sum ${dollars(a)}: half is ${dollars(a / 2)}, which gives ${preclusionWeeks(a, limit.singlePerFortnight)} weeks.`);
  return ['', '',
    `WORKED OUT BY HELLOMAAL for this question, from the reviewed rule "${RULE}". If an amount below is the member's compensation settlement and part of it is for lost earnings, give its number of weeks as "about" that many. Do not work it out again or halve it twice, and ignore an amount that is not the settlement, such as wages or legal costs.`,
    ...lines].join('\n');
}

module.exports = { workedFigures, preclusionWeeks, dollarAmounts };
