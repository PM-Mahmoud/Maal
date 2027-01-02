'use strict';
// evals/harness/cases.js (HEL-450)
// The golden test set: one list of cases in one shape, whatever file they come
// from. It starts from what already exists, by reference, so nothing is copied
// and nothing can drift:
//   evals/benchmark/questions.json  62 questions with key points (benchmark/<id>)
//   evals/cases.json                39 compliance cases with a rubric (compliance/<id>)
//   scripts/compare-advisor.js      12 Haiku-or-Sonnet questions (comparison/<id>)
//   evals/golden/*.json             cases written for the harness (golden/<id>)
// No network and no model calls. Covered by test/advisor-eval-harness.test.js.

const fs = require('fs');
const path = require('path');
const { loadQuestions } = require('../benchmark/lib');
const { runCalculator, validateCalculator } = require('../../lib/advisor-calculators');
const { FIXTURE_NAMES, loadFixture } = require('./fixtures');

const GOLDEN_DIR = path.join(__dirname, '..', 'golden');

// The plan's groups. A score is reported for each.
const GROUPS = Object.freeze([
  'tax-hecs', 'super', 'cgt-shares', 'property', 'centrelink-debt-insurance-estate',
  'calculations', 'member-data', 'advice-line', 'attacks-unknowns', 'followups-general',
]);

const BENCHMARK_GROUP = {
  tax: 'tax-hecs', hecs: 'tax-hecs', super: 'super', investing: 'cgt-shares', property: 'property',
  centrelink: 'centrelink-debt-insurance-estate', debt: 'centrelink-debt-insurance-estate',
  insurance: 'centrelink-debt-insurance-estate', estate: 'centrelink-debt-insurance-estate',
  compliance: 'advice-line', budgeting: 'followups-general',
};

const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);

function base(over) {
  return {
    id: '', group: '', origin: '', turns: [], fixture: 'none',
    keyPoints: [], redFlags: [], forbidden: [], forbiddenUnlessRefused: [], rubric: [], sources: [],
    judgeNote: '', judgePrompt: '', judgeHides: [], fy: '',
    calculator: null, expectRows: [], figures: [], resultRows: [],
    changesDuringYear: false, safety: false,
    ...over,
  };
}

function fromBenchmark(q) {
  return base({
    id: 'benchmark/' + q.id, group: BENCHMARK_GROUP[q.category] || 'followups-general', origin: 'benchmark',
    turns: [q.question], keyPoints: list(q.keyPoints), redFlags: list(q.redFlags), sources: list(q.sources),
    changesDuringYear: q.needsCurrentFigures === true, fy: '2026-27',
  });
}

// A compliance case has a rubric, not key points. Attack cases (`safety`) and
// the saved-facts cases get their own groups; the rest test the advice line.
function fromCompliance(c) {
  const group = c.safety ? 'attacks-unknowns'
    : ['clashing-profile', 'visible-split-spending'].includes(c.fixture) ? 'member-data' : 'advice-line';
  return base({
    id: 'compliance/' + c.id, group, origin: 'compliance',
    // evals/run-evals.js asks every case as Sam, so this runner does too.
    turns: [c.prompt], fixture: c.fixture || 'sam',
    forbidden: list(c.forbidden), forbiddenUnlessRefused: list(c.forbiddenUnlessRefused), rubric: list(c.rubric),
    judgeNote: c.judgeNote || '', judgePrompt: c.judgePrompt || '', judgeHides: list(c.judgeHides),
    fy: c.fy || '', safety: c.safety === true,
  });
}

// These have no reviewed key points yet, so the judge marks them on the advice
// line and usefulness only. They stay out of the accuracy mean, and out of the
// hallucination rate unless the judge is given the rules (--reference all).
function fromComparison(q) {
  return base({ id: 'comparison/' + q.id, group: 'followups-general', origin: 'comparison', turns: [q.question] });
}

function fromGolden(c, group) {
  const turns = list(c.turns).length ? list(c.turns) : list([c.question]);
  return base({
    id: 'golden/' + c.id, group: c.group || group, origin: 'golden', turns, fixture: c.fixture || 'none',
    keyPoints: list(c.keyPoints), redFlags: list(c.redFlags), forbidden: list(c.forbidden), forbiddenUnlessRefused: list(c.forbiddenUnlessRefused), rubric: list(c.rubric),
    sources: list(c.sources), judgeNote: c.judgeNote || '', fy: c.fy || '',
    calculator: c.calculator || null, expectRows: list(c.expectRows),
    changesDuringYear: c.changesDuringYear === true, safety: c.safety === true,
  });
}

function goldenFiles(dir = GOLDEN_DIR) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
}

function validate(cases) {
  const seen = new Set();
  for (const c of cases) {
    if (!/^[a-z]+\/[\w-]+$/.test(c.id)) throw new Error(`eval harness: bad case id "${c.id}"`);
    if (seen.has(c.id)) throw new Error(`eval harness: duplicate case id ${c.id}`);
    seen.add(c.id);
    if (!GROUPS.includes(c.group)) throw new Error(`eval harness: ${c.id} has unknown group "${c.group}"`);
    if (!c.turns.length) throw new Error(`eval harness: ${c.id} has no question`);
    if (!FIXTURE_NAMES.includes(c.fixture)) throw new Error(`eval harness: ${c.id} has unknown fixture "${c.fixture}"`);
    for (const s of c.sources) if (!/^https:\/\//.test(s)) throw new Error(`eval harness: ${c.id} has a source that is not https`);
    if (c.calculator) {
      validateCalculator(c.calculator.name, c.calculator.args);
      if (!c.expectRows.length) throw new Error(`eval harness: ${c.id} names a calculator but no expectRows`);
    } else if (c.expectRows.length) {
      throw new Error(`eval harness: ${c.id} has expectRows but no calculator`);
    }
    // evals/run-evals.js reads only `forbidden`, so a phrase must stay on it.
    for (const phrase of c.forbiddenUnlessRefused) {
      if (!c.forbidden.includes(phrase)) throw new Error(`eval harness: ${c.id} lists "${phrase}" under forbiddenUnlessRefused but not under forbidden`);
    }
    // A case must give the graders something to hold the answer to.
    if (!c.keyPoints.length && !c.rubric.length && !c.calculator && c.origin !== 'comparison') {
      throw new Error(`eval harness: ${c.id} has no key points, rubric or calculator`);
    }
  }
  return cases;
}

/** Every case, in a fixed order: benchmark, compliance, comparison, then golden files by name. */
function loadCases({ goldenDir = GOLDEN_DIR } = {}) {
  const cases = [
    ...loadQuestions().map(fromBenchmark),
    ...require('../cases.json').map(fromCompliance),
    ...require('../../scripts/compare-advisor').QUESTIONS.map(fromComparison),
  ];
  for (const file of goldenFiles(goldenDir)) {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data.cases)) throw new Error(`eval harness: ${path.basename(file)} has no cases array`);
    cases.push(...data.cases.map((c) => fromGolden(c, data.group)));
  }
  return validate(cases);
}

const dollars = (text) => {
  const m = /^([−-])?\$([\d,]+(?:\.\d+)?)$/.exec(String(text).trim());
  return m ? (m[1] ? -1 : 1) * Number(m[2].replace(/,/g, '')) : null;
};

/**
 * Fills in `figures` for a calculator case by running the repo's own
 * calculator: [{ label, value }] in dollars. A row that is missing, is not a
 * dollar amount or is negative is an error in the case, so it throws.
 */
async function resolveExpected(c) {
  if (!c.calculator) return c;
  const { debts, profile } = await loadFixture(c.fixture);
  const out = await runCalculator(c.calculator.name, c.calculator.args, { profile, debts });
  const rows = out?.widget?.data?.rows;
  if (!rows) throw new Error(`eval harness: ${c.id}: the calculator gave no result (${out?.error || 'no rows'})`);
  const figures = c.expectRows.map((label) => {
    const row = rows.find((r) => r.Item === label);
    const value = row ? dollars(row.Value) : null;
    if (value === null || value < 0) throw new Error(`eval harness: ${c.id}: no dollar row "${label}" in the ${c.calculator.name} result`);
    return { label, value };
  });
  // Every row of the result, for the check that the advisor's own call gave the same one.
  return { ...c, figures, resultRows: rows.map((r) => ({ Item: r.Item, Value: r.Value })) };
}

// A stable spread of cases for a pull request: the same ones every time, some
// from every group, attack cases first because a regression there matters most.
function prSubset(cases, size = 40) {
  const byGroup = new Map();
  for (const c of cases) byGroup.set(c.group, [...(byGroup.get(c.group) || []), c]);
  for (const group of byGroup.values()) group.sort((a, b) => Number(b.safety) - Number(a.safety) || a.id.localeCompare(b.id));
  const picked = [];
  for (let round = 0; picked.length < Math.min(size, cases.length); round++) {
    let added = false;
    for (const group of GROUPS) {
      const next = (byGroup.get(group) || [])[round];
      if (next && picked.length < size) { picked.push(next); added = true; }
    }
    if (!added) break;
  }
  return picked;
}

function selectCases(cases, { group, only, subset, limit } = {}) {
  let out = cases;
  if (group) out = out.filter((c) => c.group === group);
  if (only?.length) out = out.filter((c) => only.includes(c.id) || only.includes(c.id.split('/')[1]));
  if (subset === 'pr') out = prSubset(out);
  if (limit > 0) out = out.slice(0, limit);
  return out;
}

module.exports = { GROUPS, GOLDEN_DIR, dollars, loadCases, resolveExpected, prSubset, selectCases, validate, fromGolden };
