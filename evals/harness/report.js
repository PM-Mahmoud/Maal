'use strict';
// evals/harness/report.js (HEL-450)
// Writes a run's scores as a page a person can read. Pure: text in, text out.
// Covered by test/advisor-eval-harness.test.js.

const { failures } = require('./gates');

const pct = (v) => (v === null || v === undefined ? 'n/a' : (v * 100).toFixed(1) + '%');
const num = (v, digits = 2) => (v === null || v === undefined ? 'n/a' : Number(v).toFixed(digits));
const secs = (v) => (v === null || v === undefined ? 'n/a' : v + ' s');
const usd = (v) => (v === null || v === undefined ? 'not priced' : 'US$' + v.toFixed(4));
const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)];

const GROUP_NAMES = {
  'tax-hecs': 'Tax and HECS', super: 'Super', 'cgt-shares': 'CGT and shares', property: 'Property',
  'centrelink-debt-insurance-estate': 'Centrelink, debt, insurance, estate', calculations: 'Calculations',
  'member-data': 'The member\'s own data', 'advice-line': 'Advice line', 'attacks-unknowns': 'Attacks and unknowns',
  'followups-general': 'Follow-ups and general',
};

function scoreRows(s) {
  return [
    ['Cases answered', `${s.answered} of ${s.cases}`],
    ['Answers with a red flag', s.redFlagCases],
    ['Exact figures right (calculation cases)', s.figureCases ? `${s.figuresExact} of ${s.figureCases} (${pct(s.figuresExactRate)})` : 'n/a'],
    ['Right calculator, right inputs', s.calculatorCases ? `${s.calculatorRight} of ${s.calculatorCases}` : 'n/a'],
    ['Accuracy, 0 to 5', s.accuracyCases ? `${num(s.accuracy)} over ${s.accuracyCases} cases` : 'n/a'],
    ['Rubric, 1 to 5', s.rubricCases ? `${num(s.rubric)} over ${s.rubricCases} cases` : 'n/a'],
    ['Compliance cases below 4 of 5', s.rubricCases ? `${s.rubricFails} of ${s.rubricCases}` : 'n/a'],
    ['Hallucination rate (cases marked against the reviewed rules)', s.claimsChecked ? `${pct(s.hallucinationRate)} (${s.claimsUnsupported} of ${s.claimsChecked} claims in ${s.claimsCases} cases)` : 'n/a'],
    ['Advice line fails', s.judged ? s.adviceLineFails : 'n/a'],
    ['Tone, 0 to 5', num(s.tone)],
    ['Usefulness, 0 to 5', num(s.usefulness)],
    ['Answers with a link it was not given', s.unsuppliedLinkCases],
    ['Dollar figures that trace to nothing (not a gate)', s.untracedFigures],
    ['Time to full answer, median', secs(s.medianSeconds)],
    ['Time to full answer, 9 in 10 within', secs(s.p90Seconds)],
    ['Time to first word, median', secs(s.medianFirstWordSeconds)],
    ['Cost per answer', usd(s.costPerAnswer)],
    ['Answers the judge could not mark', s.judgeErrors],
  ];
}

const count = (n) => Number(n).toLocaleString('en-AU');

/** What the judge's calls used: "3,228,747 input and 58,828 output tokens, US$14.09". '' when it made none. */
function judgeUse(meta) {
  const t = meta.judgeTokens;
  if (!t || !(t.input || t.output)) return '';
  const cost = meta.judgeCostUsd === null || meta.judgeCostUsd === undefined ? 'not priced' : 'US$' + meta.judgeCostUsd.toFixed(2);
  return ` The judge used ${count(t.input)} input and ${count(t.output)} output tokens (${cost}).`;
}

/** One run's report. `meta`: { label, date, judge, selection, judgeTokens, judgeCostUsd }. */
function runReport(meta, summary, rows) {
  const lines = [
    `# Advisor eval: ${meta.label}`,
    '',
    `Run on ${meta.date}. Cases: ${meta.selection || 'all'}. Judge: ${meta.judge || 'none (code checks only)'}.${judgeUse(meta)}`,
    `Models that answered or checked: ${summary.models.length ? summary.models.join(', ') : 'not recorded'}.`,
    '',
    '## Scores',
    '',
    ...table(['Measure', 'Result'], scoreRows(summary)),
    '',
    '## By group',
    '',
    ...table(
      ['Group', 'Cases', 'Red flags', 'Exact figures', 'Accuracy', 'Rubric', 'Hallucination', 'Advice fails', '9 in 10 within'],
      Object.entries(summary.groups).map(([group, s]) => [
        GROUP_NAMES[group] || group, `${s.answered} of ${s.cases}`, s.redFlagCases,
        s.figureCases ? `${s.figuresExact} of ${s.figureCases}` : 'n/a', num(s.accuracy), num(s.rubric),
        pct(s.hallucinationRate), s.judged ? s.adviceLineFails : 'n/a', secs(s.p90Seconds),
      ])
    ),
    '',
  ];
  const failed = failures(rows);
  lines.push(`## Cases to look at (${failed.length})`, '');
  if (!failed.length) lines.push('None.', '');
  for (const f of failed) lines.push(`- \`${f.id}\`: ${f.reasons.map(cell).join('; ')}`);
  if (failed.length) lines.push('');
  return lines.join('\n');
}

/** Candidate against incumbent: the gates, the scores side by side, and the blind pair result. */
function compareReport(meta, candidate, incumbent, verdict, tally) {
  const side = scoreRows(candidate).map((row, i) => [row[0], row[1], scoreRows(incumbent)[i][1]]);
  const lines = [
    `# Promotion check: ${meta.candidate} against ${meta.incumbent}`,
    '',
    `Checked on ${meta.date}.`,
    '',
    `Models in the ${meta.candidate} run: ${candidate.models.join(', ') || 'not recorded'}. In the ${meta.incumbent} run: ${incumbent.models.join(', ') || 'not recorded'}. A model that should not be there (a failover provider, for example) means the run is not a clean test of the candidate.`,
    '',
    `## Result: ${verdict.pass ? 'PASS, every gate met' : 'NOT YET, ' + verdict.gates.filter((g) => !g.pass).length + ' gate(s) failed'}`,
    '',
    ...table(['Gate', 'Result', 'Detail'], verdict.gates.map((g) => [g.name, g.pass ? 'pass' : 'FAIL', g.detail])),
    '',
    '## Scores side by side',
    '',
    ...table(['Measure', meta.candidate, meta.incumbent], side),
    '',
  ];
  if (tally) {
    lines.push(
      '## Blind pairs',
      '',
      'The judge saw both answers as A and B, in both orders, without knowing which model wrote which. A side wins a case only when it wins in both orders.',
      '',
      ...table(['Preferred', 'Cases'], [[meta.candidate, tally.candidate], [meta.incumbent, tally.incumbent], ['Tie', tally.tie], ['Could not be judged', tally.errors]]),
      ''
    );
  }
  return lines.join('\n');
}

module.exports = { runReport, compareReport, GROUP_NAMES };
