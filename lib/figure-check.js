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
// It can't tell whether a figure is used for the right thing: a real balance
// under the wrong name still counts as quoted. The model fact-check covers that.
// Covered by test/figure-check.test.js; measured by scripts/measure-figure-check.js.

// This runs on the server while a member waits, on text they partly wrote, so
// everything it loops over is capped. Past a cap a figure may go unmatched.
const MAX = { reply: 20000, said: 40000, figures: 40, known: 40, counts: 25, rates: 8, passes: 4 };

const UNITS = { k: 1e3, thousand: 1e3, m: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
const NUMBER = '\\d+(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const UNIT = '(?:\\s?(k|m|mil|bn|b|thousand|million|billion)\\b)?';
// "$1,250.50", "A$90k", "$1.2 million", and both ends of "$5–10k" or "$400 to 500".
const money = () => new RegExp(`\\$\\s?(${NUMBER})${UNIT}(?:\\s?(?:[-–—]|to)\\s?(?!\\$)(${NUMBER})${UNIT}(?![\\d%]|\\s?(?:%|per ?cent|years?|months?|weeks?|days?)))?`, 'gi');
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

/** Dollar figures in a reply, in order: { value, step, loose, example }. */
function moneyIn(text) {
  const clean = String(text || '').slice(0, MAX.reply).replace(/https?:\/\/\S+/g, ' ');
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

/** Every number in a text, split into amounts and rates (percentages and cents per dollar). */
function numbersIn(text) {
  const amounts = [];
  const rates = [];
  for (const m of String(text || '').matchAll(plain())) {
    if (m[3]) rates.push(toNumber(m[2]) / 100); else amounts.push(toNumber(m[2], m[4]));
  }
  // "over five years" is a count in the sum too.
  for (const m of String(text || '').matchAll(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty)\b/gi)) amounts.push(WORDS[m[1].toLowerCase()]);
  return { amounts, rates };
}

// Whether `value` is what the figure says, allowing for how it was rounded.
// Rounding may move a figure by 0.5% at most. Where the reply says "about" or
// writes it short ($1.2 million), by 5% at most, and always by 0.25%, because a
// rounded monthly rate leaves "about $3,598" a dollar from the exact $3,597.
function says(figure, value) {
  if (!Number.isFinite(value)) return false;
  const gap = Math.abs(Math.abs(value) - figure.value);
  const rounding = Math.min(figure.step / 2 + 0.011, figure.value * (figure.loose ? 0.05 : 0.005));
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
function worksOut(figure, known, counts, rates, run) {
  const hit = (...values) => values.find((v) => says(figure, v)) ?? null;
  const factors = [...PERIODS, ...counts];
  // 30% tax plus the 2% Medicare levy is charged as one 32% rate.
  const charged = [...new Set([...rates, ...pairs(rates).filter((r) => r <= 0.6)])];
  const years = counts.filter((n) => n <= 50);
  for (const a of known) {
    const found = hit(
      ...factors.flatMap((n) => [a * n, a / n]),
      ...charged.flatMap((r) => [a * r, a * (1 - r), a * (1 + r), (a * r) / 12, (a * r) / 52]),
      ...rates.filter((r) => r > 0 && r <= 0.4).flatMap((r) => years.flatMap((n) => overYears(a, r, n))),
    );
    if (found !== null) return found;
    for (const b of known) {
      const both = hit(a + b, a - b, ...(a > b ? charged.map((r) => (a - b) * r) : []));
      if (both !== null) return both;
    }
  }
  // A total of three or more figures listed next to each other in the reply.
  for (let i = 0; i < run.length; i++) {
    let sum = run[i];
    for (let j = i + 1; j < Math.min(run.length, i + 15); j++) { sum += run[j]; if (says(figure, sum)) return sum; }
  }
  return null;
}

/**
 * @param {string} reply  what the member will read
 * @param {{ grounding?: string, said?: string[] }} from  what the answer was
 *   given (system prompt with member data, constants, pages and calculator
 *   results), and the messages in the chat
 * @returns {{ figures: number, quoted: number, worked: number, example: number, unmatched: number[] }}
 */
function checkFigures(reply, { grounding = '', said = [] } = {}) {
  const figures = moneyIn(reply).slice(0, MAX.figures);
  const result = { figures: figures.length, quoted: 0, worked: 0, example: 0, unmatched: [] };
  if (!figures.length) return result;
  const given = [...new Set(numbersIn(grounding).amounts)];
  const chat = numbersIn(said.join('\n').slice(-MAX.said));
  const own = numbersIn(String(reply).slice(0, MAX.reply).replace(/https?:\/\/\S+/g, ' '));
  const sources = [...given, ...chat.amounts];

  const state = figures.map((f) => (sources.some((v) => says(f, v)) ? 'quoted' : f.example ? 'example' : null));
  // Sums start from figures that are accounted for, and a figure that works out
  // can be used in the next sum. An unmatched figure never supports another.
  const counts = [...new Set([...own.amounts, ...chat.amounts])].filter((n) => n > 1 && n <= 400).slice(0, MAX.counts);
  const rates = [...new Set([...own.rates, ...chat.rates])].slice(0, MAX.rates);
  const exact = [];
  let changed = true;
  for (let pass = 0; changed && pass < MAX.passes; pass++) {
    changed = false;
    const known = [...new Set([...figures.filter((_, i) => state[i]).map((f) => f.value), ...exact, ...chat.amounts])].slice(0, MAX.known);
    figures.forEach((f, i) => {
      if (state[i]) return;
      const run = figures.filter((_, k) => state[k]).map((x) => x.value);
      const sum = worksOut(f, known, counts, rates, run);
      if (sum !== null) { state[i] = 'worked'; exact.push(sum); changed = true; }
    });
  }
  figures.forEach((f, i) => { if (state[i]) result[state[i]] += 1; else result.unmatched.push(f.value); });
  return result;
}

module.exports = { checkFigures, moneyIn, numbersIn };
