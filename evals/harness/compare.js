'use strict';
// evals/harness/compare.js (HEL-450)
// The promotion check: may a candidate model replace the one that answers
// members today? It reads two finished runs of the same cases (run.js), applies
// the gates, and writes a report. Exit code 0 means every gate passed.
//
//   node evals/harness/compare.js --candidate ~/hellomaal-evals/qwen3.jsonl --incumbent ~/hellomaal-evals/haiku-5-5.jsonl
//
//   --pairs --yes   also ask the judge to compare each pair of answers blind, in
//                   both orders (two judge calls a case; needs the judge's key)
//
// A pass needs both runs to cover the whole golden set: a --subset or --group
// run is a quick look, not a promotion check.
// The report goes next to the candidate's file. Both runs must have been marked
// by the same judge with the same reference mode, or the scores can't be compared.

const fs = require('fs');
const path = require('path');
const { loadCases } = require('./cases');
const { promotionGates, summarise, pairTally } = require('./gates');
const { judgePair, referenceFor } = require('./judge');
const { compareReport } = require('./report');
const { assertOutsideRepo, pool, readRows } = require('./run');

const labelOf = (file) => path.basename(file).replace(/\.jsonl$/, '');

function metaOf(file) {
  const summaryFile = file.replace(/\.jsonl$/, '.summary.json');
  try { return JSON.parse(fs.readFileSync(summaryFile, 'utf8')).meta || {}; } catch { return {}; }
}

/** Why two runs can't be compared, or '' when they can. */
function mismatch(candidateMeta, incumbentMeta) {
  for (const key of ['judge', 'reference']) {
    if ((candidateMeta[key] || '') !== (incumbentMeta[key] || '')) {
      return `the runs differ on ${key}: "${candidateMeta[key] || 'none'}" against "${incumbentMeta[key] || 'none'}"`;
    }
  }
  return '';
}

/** Blind pair verdicts for every case both runs answered. */
async function judgePairs(gateway, candidateRows, incumbentRows, { reference = 'facts', today = new Date(), concurrency = 2 } = {}) {
  const caseById = new Map(loadCases().map((c) => [c.id, c]));
  const theirs = new Map(incumbentRows.map((r) => [r.id, r]));
  const both = candidateRows.filter((r) => caseById.has(r.id) && r.run.answer && theirs.get(r.id)?.run.answer);
  const pairs = [];
  await pool(both, concurrency, async (r) => {
    const c = caseById.get(r.id);
    pairs.push({ id: r.id, ...(await judgePair(gateway, c, r.run.answer, theirs.get(r.id).run.answer, { reference: referenceFor(c, reference, today) })) });
  });
  return pairs.sort((a, b) => a.id.localeCompare(b.id));
}

async function main(argv = process.argv.slice(2)) {
  const value = (name) => { const i = argv.indexOf('--' + name); return i > -1 ? argv[i + 1] : undefined; };
  const candidateFile = value('candidate');
  const incumbentFile = value('incumbent');
  if (!candidateFile || !incumbentFile) { console.error('usage: compare.js --candidate <run.jsonl> --incumbent <run.jsonl> [--pairs --yes]'); return 2; }
  const outDir = path.dirname(assertOutsideRepo(candidateFile));
  const candidateRows = readRows(candidateFile);
  const incumbentRows = readRows(incumbentFile);
  if (!candidateRows.length || !incumbentRows.length) { console.error('One of the runs is empty or missing.'); return 2; }
  const candidateMeta = metaOf(candidateFile);
  const incumbentMeta = metaOf(incumbentFile);
  // Without its summary file a run does not say which judge marked it.
  if (!candidateMeta.label || !incumbentMeta.label) { console.error('A run has no .summary.json next to it, so it did not finish. Carry it on with run.js first.'); return 2; }
  const different = mismatch(candidateMeta, incumbentMeta);
  if (different) { console.error(`These runs can't be compared: ${different}. Run both again with the same settings.`); return 2; }

  const candidate = summarise(candidateRows);
  const incumbent = summarise(incumbentRows);
  const verdict = promotionGates(candidate, incumbent, { requiredIds: loadCases().map((c) => c.id) });
  let tally = null;
  if (argv.includes('--pairs') && !argv.includes('--yes')) {
    console.log(`Blind pairs were not run: they would make up to ${candidateRows.length * 2} judge calls. Add --yes to run them.\n`);
  } else if (argv.includes('--pairs')) {
    const gateway = require('../../services/gateway');
    if (!gateway.hasRole('judge')) { console.error('No judge is configured: set ANTHROPIC_EVAL_API_KEY (or ANTHROPIC_API_KEY).'); return 2; }
    const pairs = await judgePairs(gateway, candidateRows, incumbentRows, { reference: candidateMeta.reference || 'facts' });
    fs.writeFileSync(path.join(outDir, `${labelOf(candidateFile)}-vs-${labelOf(incumbentFile)}.pairs.jsonl`), pairs.map((p) => JSON.stringify(p)).join('\n') + '\n');
    tally = pairTally(pairs);
  }
  const meta = { candidate: labelOf(candidateFile), incumbent: labelOf(incumbentFile), date: new Date().toISOString().slice(0, 10) };
  const reportFile = path.join(outDir, `${meta.candidate}-vs-${meta.incumbent}.report.md`);
  fs.writeFileSync(reportFile, compareReport(meta, candidate, incumbent, verdict, tally));
  for (const g of verdict.gates) console.log(`${g.pass ? 'pass' : 'FAIL'}  ${g.name}: ${g.detail}`);
  console.log(`\n${verdict.pass ? 'Every gate passed.' : 'Not yet: a gate failed.'} Report: ${reportFile}`);
  return verdict.pass ? 0 : 1;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error((e && e.message) || e); process.exitCode = 1; });
}

module.exports = { mismatch, judgePairs, main };
