'use strict';
// evals/harness/calibrate.js (HEL-450)
// Checks the judge against a person. The judge's marks are only trusted once a
// person has marked the same 30 answers and the two agree.
//
//   1. Make the sheet (the judge's marks are left out, so they can't sway the person):
//        node evals/harness/calibrate.js sheet --run ~/hellomaal-evals/baseline.jsonl --out ~/hellomaal-evals/marks.csv
//   2. Open marks.csv in a spreadsheet, fill the "your score" column (0 to 5, see
//      evals/benchmark/RUBRIC.md), and save it as CSV.
//   3. Compare:
//        node evals/harness/calibrate.js check --run ~/hellomaal-evals/baseline.jsonl --marks ~/hellomaal-evals/marks.csv
//
// The judge passes when its accuracy mark is within 1 point of the person's on
// at least 85% of at least 30 answers. Keep both files outside the repo.
// The functions are pure and covered by test/advisor-eval-harness.test.js.

const crypto = require('crypto');
const fs = require('fs');

const CALIBRATION = Object.freeze({ answers: 30, withinPoints: 1, agreement: 0.85 });
const HEAD = ['id', 'question', 'key points', 'red flags', 'answer', 'your score (0-5)', 'your note'];

// A fixed shuffle: the same run always gives the same sample, and it is not
// the alphabetically first cases.
const order = (id) => crypto.createHash('sha256').update(id).digest('hex');

/**
 * Which answers a person should mark: `size` of them, spread evenly across the
 * groups. Only answers the judge gave an accuracy mark can be compared.
 * `rows` are a run's rows, `cases` the loaded cases (for the group).
 */
function sample(rows, size = CALIBRATION.answers) {
  const usable = rows.filter((r) => r.run.answer && r.judge && !r.judge.error && r.judge.accuracy !== null);
  const byGroup = new Map();
  for (const r of usable) byGroup.set(r.group, [...(byGroup.get(r.group) || []), r]);
  const groups = [...byGroup.keys()].sort();
  for (const g of groups) byGroup.get(g).sort((a, b) => order(a.id).localeCompare(order(b.id)));
  const picked = [];
  for (let round = 0; picked.length < Math.min(size, usable.length); round++) {
    for (const g of groups) {
      const next = byGroup.get(g)[round];
      if (next && picked.length < size) picked.push(next);
    }
  }
  return picked;
}

// A cell that starts with = + - or @ would run as a formula in a spreadsheet.
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
};

/** The sheet a person fills in. `caseById` gives each case's question, key points and red flags. */
function scoresheet(picked, caseById) {
  const lines = [HEAD.map(csvCell).join(',')];
  for (const r of picked) {
    const c = caseById.get(r.id);
    lines.push([r.id, c.turns.join('\n---\n'), c.keyPoints.join('\n'), c.redFlags.join('\n'), r.run.answer, '', ''].map(csvCell).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** CSV text into rows of cells. Handles quoted cells with commas, quotes and line breaks. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** A filled-in sheet into { id: score }. A blank or unreadable score is left out. */
function readMarks(csvText) {
  const [head, ...rows] = parseCsv(csvText);
  if (!head) return {};
  const idAt = head.findIndex((h) => h.trim().toLowerCase() === 'id');
  const scoreAt = head.findIndex((h) => /^your score/i.test(h.trim()));
  if (idAt < 0 || scoreAt < 0) throw new Error('calibrate: the sheet needs an "id" column and a "your score" column');
  const marks = {};
  for (const row of rows) {
    const raw = String(row[scoreAt] ?? '').trim();
    const value = Number(raw);
    if (raw !== '' && Number.isFinite(value) && value >= 0 && value <= 5) marks[String(row[idAt]).trim().replace(/^'/, '')] = value;
  }
  return marks;
}

/**
 * How closely the judge's accuracy marks match a person's.
 * Returns { compared, within, rate, exact, judgeHigherBy, pass, enough, apart: [{ id, person, judge }] }.
 */
function agreement(marks, rows) {
  const pairs = rows
    .filter((r) => Object.hasOwn(marks, r.id) && r.judge && !r.judge.error && r.judge.accuracy !== null)
    .map((r) => ({ id: r.id, person: marks[r.id], judge: r.judge.accuracy }));
  const within = pairs.filter((p) => Math.abs(p.person - p.judge) <= CALIBRATION.withinPoints).length;
  const rate = pairs.length ? within / pairs.length : null;
  const enough = pairs.length >= CALIBRATION.answers;
  return {
    compared: pairs.length,
    within,
    rate,
    exact: pairs.filter((p) => p.person === p.judge).length,
    // Above zero means the judge marks more kindly than the person.
    judgeHigherBy: pairs.length ? pairs.reduce((n, p) => n + (p.judge - p.person), 0) / pairs.length : null,
    enough,
    pass: enough && rate >= CALIBRATION.agreement,
    apart: pairs.filter((p) => Math.abs(p.person - p.judge) > CALIBRATION.withinPoints),
  };
}

function agreementText(a) {
  const lines = [
    `Answers compared: ${a.compared}${a.enough ? '' : ` (needs ${CALIBRATION.answers})`}`,
    `Judge within ${CALIBRATION.withinPoints} point of you: ${a.within} of ${a.compared}${a.rate === null ? '' : ` (${(a.rate * 100).toFixed(0)}%, needs ${CALIBRATION.agreement * 100}%)`}`,
    `Same mark exactly: ${a.exact}`,
    a.judgeHigherBy === null ? '' : `On average the judge marks ${Math.abs(a.judgeHigherBy).toFixed(2)} ${a.judgeHigherBy >= 0 ? 'higher' : 'lower'} than you`,
    a.pass ? 'RESULT: the judge agrees with you. Its marks can be trusted.' : 'RESULT: not yet. Do not rely on the judge until this passes.',
    ...a.apart.map((p) => `  apart: ${p.id} (you ${p.person}, judge ${p.judge})`),
  ];
  return lines.filter(Boolean).join('\n');
}

const readRows = (file) => fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));

function arg(name) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function main() {
  const command = process.argv[2];
  const run = arg('run');
  if (command === 'sheet' && run && arg('out')) {
    const { loadCases } = require('./cases');
    const { assertOutsideRepo } = require('./run');
    assertOutsideRepo(arg('out'));
    const caseById = new Map(loadCases().map((c) => [c.id, c]));
    const picked = sample(readRows(run).filter((r) => caseById.has(r.id)));
    fs.writeFileSync(arg('out'), scoresheet(picked, caseById));
    console.log(`Wrote ${picked.length} answers to ${arg('out')}. Fill in the "your score" column and save as CSV.`);
    if (picked.length < CALIBRATION.answers) console.log(`Only ${picked.length} answers have a judge accuracy mark; the check needs ${CALIBRATION.answers}.`);
    return 0;
  }
  if (command === 'check' && run && arg('marks')) {
    const result = agreement(readMarks(fs.readFileSync(arg('marks'), 'utf8')), readRows(run));
    console.log(agreementText(result));
    return result.pass ? 0 : 1;
  }
  console.error('usage: calibrate.js sheet --run <run.jsonl> --out <marks.csv>\n       calibrate.js check --run <run.jsonl> --marks <marks.csv>');
  return 2;
}

if (require.main === module) process.exitCode = main();

module.exports = { CALIBRATION, sample, scoresheet, parseCsv, readMarks, agreement, agreementText, readRows };
