'use strict';
// How often does lib/figure-check.js flag an answer that was marked good, and
// how often does it notice a figure that was changed? (HEL-300)
//
//   node scripts/measure-figure-check.js <advisor-benchmark folder> [--show]
//
// Reads the saved runs of the daily advisor comparison (kept outside this
// repository). The files don't hold the member data, calculator results or
// pages each answer was given, so a flag here can be a figure that was fine:
// read the rate as the most it would be. --show prints the flagged figures and
// is for reading on your own machine: the answers can hold account figures.
const fs = require('node:fs');
const path = require('node:path');
const { checkFigures, moneyIn } = require('../lib/figure-check');
const { buildConstantsPrompt } = require('../lib/au-constants');

const [root, flag] = process.argv.slice(2);
if (!root) { console.error('Usage: node scripts/measure-figure-check.js <advisor-benchmark folder> [--show]'); process.exit(1); }

const readLines = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
// Only the first eight columns are used, and none of them holds a comma.
const readScores = (file) => fs.readFileSync(file, 'utf8').split('\n').slice(1).map((l) => l.split(','))
  .filter((c) => c[2] === 'hellomaal').map((c) => ({ id: c[0], accuracy: Number(c[3]) }));

const grounding = buildConstantsPrompt(new Date('2026-12-29'));
const bank = new Map();
const addQuestions = (list) => { for (const q of list || []) if (q?.id && q.question) bank.set(q.id, q.question); };
addQuestions(JSON.parse(fs.readFileSync(path.join(root, 'question-bank.json'), 'utf8')).questions);

const groups = { 'accuracy 5': [], 'accuracy 4': [], 'accuracy 0 to 3': [] };
for (const run of fs.readdirSync(path.join(root, 'runs')).sort()) {
  const dir = path.join(root, 'runs', run);
  if (!fs.existsSync(path.join(dir, 'answers-hellomaal.jsonl')) || !fs.existsSync(path.join(dir, 'scores.csv'))) continue;
  const today = path.join(dir, 'questions-today.json');
  if (fs.existsSync(today)) { const q = JSON.parse(fs.readFileSync(today, 'utf8')); addQuestions(Array.isArray(q) ? q : q.questions); }
  const scores = new Map(readScores(path.join(dir, 'scores.csv')).map((s) => [s.id, s.accuracy]));
  for (const a of readLines(path.join(dir, 'answers-hellomaal.jsonl'))) {
    const accuracy = scores.get(a.id);
    if (!Number.isFinite(accuracy)) continue;
    const said = [bank.get(a.id) || ''];
    if (!said[0]) console.error('no question found for', a.id);
    groups[accuracy === 5 ? 'accuracy 5' : accuracy === 4 ? 'accuracy 4' : 'accuracy 0 to 3'].push({ run, id: a.id, answer: String(a.answer || ''), said });
  }
}

const pct = (n, of) => (of ? `${n} of ${of} (${((100 * n) / of).toFixed(1)}%)` : 'none');
for (const [name, answers] of Object.entries(groups)) {
  let withMoney = 0; let flagged = 0; let figures = 0; let unmatched = 0; const tried = { exact: 0, round: 0 }; const noticed = { exact: 0, round: 0 };
  for (const a of answers) {
    const r = checkFigures(a.answer, { grounding, said: a.said });
    if (!r.figures) continue;
    withMoney += 1; figures += r.figures; unmatched += r.unmatched.length;
    if (r.unmatched.length) {
      flagged += 1;
      if (flag === '--show') console.log(`  ${a.run} ${a.id}: ${r.unmatched.join(', ')}`);
    }
    // Make each figure of $100 or more wrong in turn, and see if it is noticed:
    // once exact (13% more), once round (two digits, 10% to 40% off).
    for (const { value } of moneyIn(a.answer).filter((f) => f.value >= 100)) {
      const shown = '$' + value.toLocaleString('en-AU');
      if (!a.answer.includes(shown)) continue;
      const digit = 10 ** (Math.floor(Math.log10(value)) - 1);
      const wrongs = { exact: [value * 1.13], round: [0.6, 0.75, 0.9, 1.1, 1.25, 1.4].map((x) => Math.round((value * x) / digit) * digit) };
      for (const [kind, list] of Object.entries(wrongs)) {
        for (const wrong of list) {
          tried[kind] += 1;
          const text = a.answer.replace(shown, '$' + Math.round(wrong).toLocaleString('en-AU'));
          if (checkFigures(text, { grounding, said: a.said }).unmatched.length > r.unmatched.length) noticed[kind] += 1;
        }
      }
    }
  }
  console.log(`${name}: ${answers.length} answers, ${withMoney} with a dollar figure`);
  console.log(`  flagged: ${pct(flagged, withMoney)}; figures unmatched: ${pct(unmatched, figures)}`);
  console.log(`  wrong figures noticed: exact ${pct(noticed.exact, tried.exact)}, round ${pct(noticed.round, tried.round)}`);
}
