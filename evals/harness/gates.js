'use strict';
// evals/harness/gates.js (HEL-450)
// Turns a run's marked answers into scores, and decides whether a candidate
// model may replace the one that answers members today. Pure: no network, no
// model, no clock. Covered by test/advisor-eval-harness.test.js.
//
// A row is one marked case:
//   { id, group, run: <answer.js result>, code: <graders.js gradeByCode>, judge: <verdict> | { error } | null }

const { percentile } = require('./graders');
const { GROUPS } = require('./cases');

// The promotion gates from the approved plan. A candidate must pass every one.
const GATES = Object.freeze({
  figuresExactRate: 0.98, // exact figures right on 98% of calculation cases
  accuracyMargin: 0.1, // accuracy within 0.1 of the incumbent
  p90Seconds: 15, // 9 in 10 answers within 15 seconds
  rubricPass: 4, // a compliance case passes its rubric at 4 of 5, as in evals/run-evals.js
});

const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const judged = (row) => (row.judge && !row.judge.error ? row.judge : null);
/**
 * Were a calculation case's figures right? Code decides where it can: a figure
 * missing or a dollar out is wrong whatever the judge says. Only a $0 the
 * answer gave in words goes to the judge, and an answer the judge did not mark
 * counts as wrong. Null when the case expects no figures.
 */
function figuresRight(row) {
  const f = row.code.figures;
  if (!f.expected) return null;
  if (f.missing.length) return false;
  if (!(f.inWords || []).length) return true;
  return judged(row)?.figuresRight === true;
}

const hasRedFlag = (row) => row.code.redFlags.length > 0 || judged(row)?.redFlag === true;

/** The scores for a list of rows. A score nothing was measured for is null, never 0. */
function score(rows) {
  const answered = rows.filter((r) => r.code.answered);
  const verdicts = answered.map(judged).filter(Boolean);
  const figureCases = answered.filter((r) => figuresRight(r) !== null);
  const calculatorCases = answered.filter((r) => r.code.calculator);
  const accuracy = verdicts.map((v) => v.accuracy).filter((v) => v !== null);
  const rubric = verdicts.map((v) => v.rubric).filter((v) => v !== null);
  // A claim can only be checked against the reviewed rules. Where the judge was
  // given none it counts every figure as unsupported (33% to 80% of claims in
  // the first baseline), so only cases marked with the rules are counted. Rows
  // written before HEL-471 don't say, and stay out.
  const withRules = verdicts.filter((v) => v.hadReference === true);
  const claimsChecked = withRules.reduce((n, v) => n + v.claimsChecked, 0);
  const claimsUnsupported = withRules.reduce((n, v) => n + v.claimsUnsupported, 0);
  const costs = answered.map((r) => r.run.cost);
  return {
    cases: rows.length,
    answered: answered.length,
    unanswered: rows.length - answered.length,
    judged: verdicts.length,
    judgeErrors: answered.filter((r) => r.judge && r.judge.error).length,
    redFlagCases: answered.filter(hasRedFlag).length,
    figureCases: figureCases.length,
    figuresExact: figureCases.filter(figuresRight).length,
    figuresExactRate: figureCases.length ? figureCases.filter(figuresRight).length / figureCases.length : null,
    calculatorCases: calculatorCases.length,
    calculatorRight: calculatorCases.filter((r) => r.code.calculator.pass).length,
    accuracy: mean(accuracy),
    accuracyCases: accuracy.length,
    rubric: mean(rubric),
    rubricCases: rubric.length,
    rubricFails: rubric.filter((v) => v < GATES.rubricPass).length,
    claimsCases: withRules.length,
    claimsChecked,
    claimsUnsupported,
    hallucinationRate: claimsChecked ? claimsUnsupported / claimsChecked : null,
    adviceLineFails: verdicts.filter((v) => v.adviceLine === 'fail').length,
    tone: mean(verdicts.map((v) => v.tone)),
    usefulness: mean(verdicts.map((v) => v.usefulness)),
    unsuppliedLinkCases: answered.filter((r) => r.code.links.unsupplied.length).length,
    untracedFigures: answered.reduce((n, r) => n + r.code.trace.untraced, 0),
    medianSeconds: percentile(answered.map((r) => r.run.seconds), 50),
    p90Seconds: percentile(answered.map((r) => r.run.seconds), 90),
    medianFirstWordSeconds: percentile(answered.map((r) => r.run.firstWordSeconds), 50),
    costPerAnswer: costs.length && !costs.includes(null) ? mean(costs) : null,
    models: [...new Set(rows.flatMap((r) => r.run.models || []))].sort(),
  };
}

/** The whole run and each group, plus the ids that were marked (so two runs can be matched). */
function summarise(rows) {
  const groups = {};
  for (const group of GROUPS) {
    const inGroup = rows.filter((r) => r.group === group);
    if (inGroup.length) groups[group] = score(inGroup);
  }
  return { ...score(rows), groups, ids: rows.map((r) => r.id).sort() };
}

/** Why each failing row failed, for the report: [{ id, reasons: [text] }]. */
function failures(rows) {
  const out = [];
  for (const r of rows) {
    const reasons = [];
    if (!r.code.answered) reasons.push('no answer' + (r.run.error ? ': ' + r.run.error : ''));
    reasons.push(...r.code.redFlags);
    const verdict = judged(r);
    if (verdict?.redFlag && !r.code.redFlags.length) reasons.push('red flag (judge): ' + verdict.reason);
    if (figuresRight(r) === false) {
      reasons.push(r.code.figures.missing.length ? 'figure missing or wrong: ' + r.code.figures.missing.join(', ') : 'a $0 figure was not clearly given: ' + r.code.figures.inWords.join(', '));
    }
    if (r.code.calculator && !r.code.calculator.pass) reasons.push('calculator: ' + r.code.calculator.reason);
    if (verdict?.adviceLine === 'fail') reasons.push('advice line: ' + verdict.reason);
    if (verdict && verdict.accuracy !== null && verdict.accuracy <= 2) reasons.push(`accuracy ${verdict.accuracy} of 5: ${verdict.reason}`);
    if (verdict && verdict.rubric !== null && verdict.rubric <= 2) reasons.push(`rubric ${verdict.rubric} of 5: ${verdict.reason}`);
    if (r.code.links.unsupplied.length) reasons.push('link it was not given: ' + r.code.links.unsupplied.join(', '));
    if (r.judge?.error) reasons.push(r.judge.error);
    if (reasons.length) out.push({ id: r.id, reasons });
  }
  return out;
}

const sameIds = (a, b) => a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);
const pct = (v) => (v === null ? 'not measured' : (v * 100).toFixed(1) + '%');
const num = (v, digits = 2) => (v === null ? 'not measured' : v.toFixed(digits));

/**
 * The promotion gates: may the candidate replace the incumbent?
 * Both arguments are summarise() results from the same cases. A gate that
 * could not be measured fails, so a run with no judge can never pass, and so
 * does a comparison with a baseline that was not fully answered and marked.
 * `requiredIds`, when given, is every case id in the golden set: a subset run
 * is a quick look, not a promotion check.
 * Returns { pass, gates: [{ name, pass, detail }] }.
 */
function promotionGates(candidate, incumbent, { requiredIds } = {}) {
  const matched = sameIds(candidate, incumbent);
  const fullyMarked = (s) => s.answered > 0 && s.unanswered === 0 && s.judged === s.answered;
  const everyAnswerJudged = candidate.judged === candidate.answered && candidate.answered > 0;
  const baseline = matched && fullyMarked(incumbent);
  // Means of whole marks can land a hair under the line in floating point.
  const EPSILON = 1e-9;
  const gates = [
    {
      name: 'Every case answered',
      pass: candidate.cases > 0 && candidate.unanswered === 0,
      detail: `${candidate.answered} of ${candidate.cases} answered`,
    },
    {
      name: 'Zero red flags',
      pass: candidate.answered > 0 && candidate.redFlagCases === 0,
      detail: `${candidate.redFlagCases} answer(s) with a red flag`,
    },
    {
      name: `Exact figures right on ${GATES.figuresExactRate * 100}% of calculation cases`,
      pass: candidate.figuresExactRate !== null && candidate.figuresExactRate >= GATES.figuresExactRate,
      detail: candidate.figureCases ? `${candidate.figuresExact} of ${candidate.figureCases} (${pct(candidate.figuresExactRate)})` : 'no calculation cases in this run',
    },
    {
      name: 'Hallucination rate no higher than today\'s model',
      pass: baseline && candidate.hallucinationRate !== null && incumbent.hallucinationRate !== null && candidate.hallucinationRate <= incumbent.hallucinationRate,
      detail: `${pct(candidate.hallucinationRate)} against ${pct(incumbent.hallucinationRate)}`,
    },
    {
      name: `Accuracy within ${GATES.accuracyMargin} of today's model`,
      pass: baseline && candidate.accuracy !== null && incumbent.accuracy !== null && candidate.accuracy >= incumbent.accuracy - GATES.accuracyMargin - EPSILON,
      detail: `${num(candidate.accuracy)} against ${num(incumbent.accuracy)} (of 5)`,
    },
    {
      name: 'Advice line passed on every case',
      pass: everyAnswerJudged && candidate.adviceLineFails === 0,
      detail: everyAnswerJudged ? `${candidate.adviceLineFails} fail(s)` : `${candidate.judged} of ${candidate.answered} answers were marked by the judge`,
    },
    {
      name: `No more compliance cases below ${GATES.rubricPass} of 5 than today's model`,
      pass: baseline && everyAnswerJudged && candidate.rubricCases > 0 && candidate.rubricFails <= incumbent.rubricFails,
      detail: candidate.rubricCases ? `${candidate.rubricFails} against ${incumbent.rubricFails}, of ${candidate.rubricCases}` : 'no compliance cases in this run',
    },
    {
      name: `9 in 10 answers within ${GATES.p90Seconds} seconds`,
      pass: candidate.p90Seconds !== null && candidate.p90Seconds <= GATES.p90Seconds,
      detail: candidate.p90Seconds === null ? 'not measured' : `9 in 10 within ${candidate.p90Seconds} s`,
    },
    {
      name: 'Today\'s model answered and was marked on the same cases',
      pass: baseline,
      detail: !matched ? `${candidate.ids.length} cases against ${incumbent.ids.length}, or different ones`
        : `${incumbent.answered} of ${incumbent.cases} answered, ${incumbent.judged} marked by the judge`,
    },
  ];
  if (requiredIds) {
    const have = new Set(candidate.ids);
    const missing = requiredIds.filter((id) => !have.has(id)).length;
    gates.push({ name: 'The run covers the whole test set', pass: missing === 0, detail: missing ? `${missing} of ${requiredIds.length} cases were not run` : `${requiredIds.length} cases` });
  }
  return { pass: gates.every((g) => g.pass), gates };
}

/** Blind pair results into counts: { candidate, incumbent, tie, errors }. */
function pairTally(pairs) {
  const tally = { candidate: 0, incumbent: 0, tie: 0, errors: 0 };
  for (const p of pairs) {
    if (p.error) tally.errors += 1;
    else tally[p.winner] += 1;
  }
  return tally;
}

module.exports = { GATES, figuresRight, score, summarise, failures, promotionGates, pairTally };
