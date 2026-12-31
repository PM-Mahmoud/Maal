'use strict';
// Sums the app works out itself and hands to the advisor with the question
// (HEL-424). The compensation rule gave the method and an example, and answers
// still said 148, 64 and 56 weeks for $200,000 instead of 74. So when a message
// asks about a compensation payout and a Centrelink payment, and names an
// amount, the weeks are worked out here and the model only has to repeat them.

const { getConstants } = require('./au-constants');
const { ruleMatches } = require('./rule-sources');

const RULE = 'Compensation payouts and Centrelink';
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

// "$200,000", "$200 000", "$200k", "AUD 200,000", "$1.2 million", "200 grand",
// "200,000 dollars". Whole dollars, in the order they are written.
function dollarAmounts(text) {
  const out = [];
  const re = /(\$\s?|\baud\s?)?(\d{1,3}(?:,\d{3})+|(?<=\$\s?)\d{1,3}(?: \d{3})+|\d+)(\.\d+)?\s?(k|grand|thousand|m|mill?|million)?\b(\s?dollars)?/gi;
  for (const [, sign, whole, fraction = '', unit = '', word] of String(text || '').matchAll(re)) {
    if (!sign && !word && !/^(?:k|grand|thousand|mill?|million)$/i.test(unit)) continue;
    const scale = /^m/i.test(unit) ? 1e6 : unit ? 1e3 : 1;
    const amount = Math.round(Number(whole.replace(/[, ]/g, '') + fraction) * scale);
    if (amount >= MIN_LUMP_SUM && !out.includes(amount)) out.push(amount);
  }
  return out;
}

const SETTLEMENT = /settl|lump sum|pay-?out|compensation|\bcompo?\b|workcover|\btac\b/i;
// The rule counts the amount awarded for lost earnings, not half, after a
// contested hearing, so no sum is offered when one may be involved.
const HEARING = /\bcourt|\bjudge|\bhearing|\baward|\btribunal|\bverdict|\btrial/i;
const EARLIER = /\byears? ago\b|\blast year\b/i;
const NEW_AMOUNT = /\b(?:it|that|they)(?:['’]s| was| were| is| had been)\b|\binstead\b|\b(?:how|what) about\b/i;

// The settlement among the amounts in a message: the only one named next to a
// settlement word, or the only amount there is. Null when that is not clear.
function settlementIn(message, isFollowUp) {
  const all = dollarAmounts(message);
  if (!all.length) return undefined;
  // A comma inside a number is not the end of a clause.
  const near = message.split(/[;!?\n]|\.\s|,\s|\band\b/i).filter((c) => SETTLEMENT.test(c)).flatMap(dollarAmounts);
  const named = [...new Set(near)];
  if (named.length) return named.length === 1 ? named[0] : null;
  if (isFollowUp) return all.length === 1 && NEW_AMOUNT.test(message) ? all[0] : undefined;
  return all.length === 1 ? all[0] : null;
}

const dollars = (n) => '$' + Math.round(n).toLocaleString('en-AU');

// Text for the end of the system prompt, or '' when there is nothing safe to
// work out: the rule itself is still in the prompt. `questions` are the member's
// latest messages, newest last, so "what if it was $300,000?" is covered too.
function workedFigures(questions, date) {
  const asked = (questions || []).map((q) => String(q || '').slice(0, 4000));
  const text = asked.join('\n');
  const set = getConstants(date);
  const rule = (set.reviewedRules || []).find((r) => r.topic === RULE);
  const limit = set.pensionIncomeCutOut;
  if (!rule || !limit || !ruleMatches(rule, text)) return '';
  const today = date ? String(date).slice(0, 10) : new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
  // The limit on the day of the settlement counts, so an old limit, or a
  // settlement from an earlier time, would give a wrong number of weeks.
  if (set.stale || today < limit.from || today > limit.until) return '';
  const years = (text.match(/\b20[0-3]\d\b/g) || []).map(Number);
  if (HEARING.test(text) || EARLIER.test(text) || years.some((y) => y <= Number(limit.from.slice(0, 4)))) return '';
  let sum;
  for (let i = asked.length - 1; i >= 0 && sum === undefined; i--) sum = settlementIn(asked[i], i > 0);
  if (!sum) return '';
  return ['', '',
    `WORKED OUT BY HELLOMAAL for this question, from the reviewed rule "${RULE}", for a settlement now that includes lost earnings:`,
    `- Lump sum ${dollars(sum)}: half is ${dollars(sum / 2)}, which gives ${preclusionWeeks(sum, limit.singlePerFortnight)} weeks.`,
    `Give this as "about" that many weeks and do not halve it again. If they settled before ${limit.from}, or a court or tribunal decided the amount, this figure does not apply: use the rule instead.`].join('\n');
}

module.exports = { workedFigures, preclusionWeeks, dollarAmounts };
