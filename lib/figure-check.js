'use strict';
// lib/figure-check.js: does every dollar figure in an advisor reply come from
// somewhere (HEL-300)? A figure is accounted for when it is
//   quoted   in what the answer was given: the member's data, their question,
//            a calculator result, the FY constants or an official page;
//   worked   out correctly from figures already accounted for (a sum, a
//            difference, a percentage, a year from a month, simple growth);
//   example  part of an example the reply says is one ("say you earn $80,000").
// Anything else is unmatched. Pure: no model, no network, and it changes
// nothing. services/advisor.js reports the counts only.
// A wrong round figure ("about $57,000") often matches some sum by chance, more
// so in an answer with many numbers: about half pass. Wrong unrounded ones mostly don't.
// It also can't tell whether a figure is used for the right thing: a real balance
// under the wrong name still counts as quoted. The model fact-check covers that.
// Covered by test/figure-check.test.js; measured by scripts/measure-figure-check.js.

// This runs on the server while a member waits, on text they partly wrote, so
// everything it loops over is capped. Past a cap a figure may go unmatched.
const MAX = { reply: 20000, said: 40000, figures: 40, known: 40, counts: 12, years: 6, rates: 8, passes: 4 };

const UNITS = { k: 1e3, thousand: 1e3, m: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const NUMBER = '\\d+(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const UNIT = '(?:\\s?(k|m|mil|bn|b|thousand|million|billion)\\b)?';
// "$1,250.50", "A$90k", "$1.2 million", and both ends of "$5–10k" or "$400 to 500".
const money = () => new RegExp(`\\$\\s?(${NUMBER})${UNIT}(?:\\s?(?:[-–—]|to)\\s?(?!\\$)(${NUMBER})${UNIT}(?![\\d%]|[.,]\\d|\\s?(?:%|per ?cent|years?|months?|weeks?|days?|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))?`, 'gi');
const plain = () => new RegExp(`(\\$\\s?)?(${NUMBER})(?:(\\s?%|\\s?per ?cent\\b|c\\b|\\s?cents\\b)|${UNIT})`, 'gi');

const ABOUT = /(?:\babout|\baround|\broughly|\bapprox(?:\.|imately)?|\bnearly|\balmost|\bclose to|\bjust (?:over|under|above|below)|\bover|\bunder|\bmore than|\bless than|~|≈)\s*(?:A|AU)?$/i;
const EXAMPLE = /\b(?:for example|for instance|e\.g\.?|example|suppose|imagine|hypothetical(?:ly)?|to illustrate|illustration|let[’']?s say|say you|say,|if you (?:had|earned|invested|put|saved|borrowed|owed|paid)|if [^.,;$]{0,40}\b(?:falls?|drops?|rises?|goes (?:up|down)|increases?|decreases?) (?:by|to)\b)/i;
const PER = /\b(?:per|every|each|extra|a)\s*(?:A|AU)?$/i;

const toNumber = (digits, unit) => Number(digits.replace(/,/g, '')) * (UNITS[String(unit || '').toLowerCase()] || 1);

// The size of one step in the figure as written: $1,250 → 10, $1.2m → 100,000.
function stepOf(digits, unit) {
  const scale = UNITS[String(unit || '').toLowerCase()] || 1;
  const decimals = (digits.split('.')[1] || '').length;
  if (decimals) return scale / 10 ** decimals;
  const zeros = /0*$/.exec(digits.replace(/,/g, ''))[0].length;
  return scale * 10 ** zeros;
}

// Web addresses and bold or italic marks, which would hide the "about" in "about **$3,100**".
const plainText = (text) => String(text || '').slice(0, MAX.reply).replace(/https?:\/\/\S+/g, ' ').replace(/[*_]/g, '');

/** Dollar figures in a reply, in order: { value, step, loose, example }. */
function moneyIn(text) {
  const clean = plainText(text);
  const out = [];
  for (const m of clean.matchAll(money())) {
    const before = clean.slice(Math.max(0, m.index - 24), m.index);
    // The words before it in the same sentence. "e.g. $80,000" is one sentence.
    const lead = clean.slice(Math.max(0, m.index - 200), m.index).split(/\n|(?<!e\.g)[.!?]\s/i).pop();
    const example = EXAMPLE.test(lead);
    const add = (digits, unit) => {
      const value = toNumber(digits, unit);
      if (value > 1) out.push({ value, step: stepOf(digits, unit), loose: ABOUT.test(before) || Boolean(unit), example: example || (PER.test(before) && [10, 100, 1000].includes(value)) });
    };
    add(m[1], m[2] || (m[3] ? m[4] : ''));
    if (m[3]) add(m[3], m[4]);
  }
  return out;
}

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30 };

/**
 * Every number in a text: `amounts` (all of them, with or without a $), `rates`
 * (percentages and cents per dollar), `counts` (no $) and `years` ("5 years").
 */
function numbersIn(text) {
  const amounts = [];
  const rates = [];
  const counts = [];
  const years = [];
  const all = String(text || '');
  for (const m of all.matchAll(plain())) {
    if (m[3]) { rates.push(toNumber(m[2]) / 100); continue; }
    const value = toNumber(m[2], m[4]);
    amounts.push(value);
    if (!m[1]) counts.push(value);
    if (!m[1] && /^[\s-]?(?:years?|yrs?)\b/i.test(all.slice(m.index + m[0].length, m.index + m[0].length + 8))) years.push(value);
  }
  // "over five years" is a count in the sum too.
  for (const m of String(text || '').matchAll(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty)\b([\s-]years?\b)?/gi)) {
    counts.push(WORDS[m[1].toLowerCase()]);
    if (m[2]) years.push(WORDS[m[1].toLowerCase()]);
  }
  return { amounts, rates, counts, years };
}

// Whether `value` is what the figure says, allowing for how it was rounded.
// Rounding may move a figure by 0.5% at most. Where the reply says "about" or
// writes it short ($1.2 million), by 5% at most, and always by 0.25%, because a
// rounded monthly rate leaves "about $3,598" a dollar from the exact $3,597.
function says(figure, value, most = 0.05) {
  if (!Number.isFinite(value)) return false;
  const gap = Math.abs(Math.abs(value) - figure.value);
  const rounding = Math.min(figure.step / 2 + 0.011, Math.max(0.511, figure.value * (figure.loose ? most : 0.005))); // to the dollar is always fine
  return gap <= Math.max(0.011, rounding, figure.loose ? figure.value * 0.0025 : 0);
}

const PERIODS = [2, 4, 12, 26, 52, 365, 52 / 12, 26 / 12, 365 / 7, 365 / 12];
const pairs = (list) => list.flatMap((a, i) => list.slice(i + 1).map((b) => a + b));

// What a loan, or savings left to grow, comes to: `r` a year over `n` years.
function overYears(a, r, n) {
  const m = r / 12;
  const months = n * 12;
  const repayment = (a * m) / (1 - (1 + m) ** -months);
  return [
    a * r * n, a * (1 + r) ** n, a * (1 + m) ** months, // simple, yearly and monthly growth
    repayment, repayment * months, repayment * months - a, // each month, in total, interest
  ];
}

// The unrounded sum behind a figure, or null. `known` holds figures already
// accounted for, with the unrounded value of each one that was itself a sum.
// A sum has far more ways to match by chance than a quote, so it must come
// within 1% even where the reply says "about". `member` holds the member's own
// figures, which are used one at a time: their pairs would match almost anything.
function worksOut(figure, { known, member, counts, years, rates, run }) {
  const near = (v) => says(figure, v, 0.01);
  const hit = (...values) => values.find(near) ?? null;
  const factors = [...PERIODS, ...counts];
  // 30% tax plus the 2% Medicare levy is charged as one 32% rate.
  const charged = [...new Set([...rates, ...pairs(rates).filter((r) => r <= 0.6)])];
  for (const a of new Set([...known, ...member])) {
    const found = hit(
      ...factors.flatMap((n) => [a * n, a / n]),
      ...charged.flatMap((r) => [a * r, a * (1 - r), a * (1 + r), (a * r) / 12, (a * r) / 52]),
      ...rates.filter((r) => r > 0 && r <= 0.4).flatMap((r) => years.flatMap((n) => overYears(a, r, n))),
    );
    if (found !== null) return found;
    if (!known.includes(a)) continue;
    for (const b of known) {
      const both = hit(a + b, a - b, ...(a > b ? charged.map((r) => (a - b) * r) : []));
      if (both !== null) return both;
    }
  }
  // A total of three or more figures listed next to each other in the reply.
  for (let i = 0; i < run.length; i++) {
    let sum = run[i];
    for (let j = i + 1; j < Math.min(run.length, i + 15); j++) { sum += run[j]; if (near(sum)) return sum; }
  }
  return null;
}

// Sums written out in the reply, "$2,000 − $640 − $220.80": [[2000, -640, -220.8]].
function writtenSums(text) {
  const one = `\\$\\s?(?:${NUMBER})`;
  return [...text.matchAll(new RegExp(`${one}(?:\\s?[+−–-]\\s?${one})+`, 'g'))].slice(0, MAX.figures)
    .map((m) => [...m[0].matchAll(new RegExp(`([+−–-]?)\\s?\\$\\s?(${NUMBER})`, 'g'))]
      .map(([, sign, digits]) => (sign && sign !== '+' ? -1 : 1) * toNumber(digits)));
}

/**
 * @param {string} reply  what the member will read
 * @param {{ grounding?: string, member?: string, said?: string[], earlier?: string[] }} from
 *   grounding: all the answer was given (system prompt with member data,
 *   constants, pages and calculator results); member: the member's own data in
 *   it, which sums may start from; said: the member's messages; earlier: the
 *   advisor's earlier answers. A figure found only there is `repeated`: an
 *   earlier answer saying it doesn't make it right.
 * @returns {{ figures: number, quoted: number, worked: number, example: number, repeated: number, unmatched: number[] }}
 */
function checkFigures(reply, { grounding = '', member = '', said = [], earlier = [] } = {}) {
  const figures = moneyIn(reply).slice(0, MAX.figures);
  const result = { figures: figures.length, quoted: 0, worked: 0, example: 0, repeated: 0, unmatched: [] };
  if (!figures.length) return result;
  // Without a $ or a comma, a small number or a year is a date, an age or a count.
  const given = [...new Set(numbersIn(grounding).amounts)].filter((n) => !(Number.isInteger(n) && (n < 32 || (n >= 1900 && n <= 2100))));
  const mine = [...new Set(numbersIn(member).amounts)].filter((n) => n >= 32 && !(n >= 1900 && n <= 2100)).slice(0, MAX.known);
  const before = numbersIn(earlier.join('\n').slice(-MAX.said)).amounts;
  const chat = numbersIn(said.join('\n').slice(-MAX.said));
  const own = numbersIn(plainText(reply));
  const sources = [...given, ...chat.amounts];

  const state = figures.map((f) => (sources.some((v) => says(f, v)) ? 'quoted' : f.example ? 'example' : null));
  // Sums start from figures that are accounted for, and a figure that works out
  // can be used in the next sum. An unmatched figure never supports another.
  const counts = [...new Set([...own.counts, ...chat.counts])].filter((n) => n > 1 && n <= 400).slice(0, MAX.counts);
  const years = [...new Set([...own.years, ...chat.years])].filter((n) => n > 0 && n <= 50).slice(0, MAX.years);
  const rates = [...new Set([...own.rates, ...chat.rates])].slice(0, MAX.rates);
  const sums = writtenSums(plainText(reply));
  const exact = /\$1(?![\d.,]*\d)/.test(plainText(reply)) ? [1] : []; // "$1 a load"
  let changed = true;
  for (let pass = 0; changed && pass < MAX.passes; pass++) {
    changed = false;
    const ok = figures.filter((_, i) => state[i]);
    for (const sum of sums) {
      const total = sum.reduce((a, b) => a + b, 0);
      if (!exact.includes(total) && sum.every((n) => ok.some((f) => says(f, n)))) exact.push(total);
    }
    const known = [...new Set([...figures.filter((_, i) => state[i]).map((f) => f.value), ...exact, ...chat.amounts])].slice(0, MAX.known);
    figures.forEach((f, i) => {
      if (state[i]) return;
      const run = figures.filter((_, k) => state[k]).map((x) => x.value);
      if (exact.some((v) => says(f, v, 0.01))) { state[i] = 'worked'; changed = true; return; }
      const sum = worksOut(f, { known, member: mine, counts, years, rates, run });
      if (sum !== null) { state[i] = 'worked'; exact.push(sum); changed = true; }
    });
  }
  figures.forEach((f, i) => { if (!state[i] && before.some((v) => says(f, v))) state[i] = 'repeated'; });
  figures.forEach((f, i) => { if (state[i]) result[state[i]] += 1; else result.unmatched.push(f.value); });
  return result;
}

module.exports = { checkFigures, moneyIn, numbersIn };
