'use strict';
// evals/harness/run.js (HEL-450)
// Runs the golden set against the advisor as it is configured right now, marks
// every answer and writes the scores. Whatever model the environment points the
// advisor at is the model under test; --label names the run.
//
//   node evals/harness/run.js --out ~/hellomaal-evals --label haiku-5-5            (shows the plan and stops)
//   node evals/harness/run.js --out ~/hellomaal-evals --label haiku-5-5 --yes      (runs it)
//
//   --group <name>      one group only (see GROUPS in cases.js)
//   --only id1,id2      these cases only
//   --subset pr         the fixed 40-case spread for pull requests
//   --limit <n>         the first n cases after the filters above
//   --no-judge          code checks only: no judge calls, and the gates can't pass
//   --reference <mode>  which cases the judge gets the reviewed rules for: facts (default), all, none
//   --concurrency <n>   cases in flight at once, 1 to 4 (default 2)
//
// Writes <label>.jsonl (one marked answer per line), <label>.summary.json and
// <label>.report.md into --out, which must be outside the repo: the answers are
// not for a public repository. A run that stops part way carries on from the
// cases already in <label>.jsonl.
//
// Needs the advisor's AI keys in the environment (dev keys, never production:
// CLAUDE.md) and, for the judge, ANTHROPIC_EVAL_API_KEY or ANTHROPIC_API_KEY.
// Every case uses an invented person and no member's data is read. Run it
// without DATABASE_URL, so the advisor's library lookup and the usage totals
// stay out of a real database.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { GROUPS, loadCases, resolveExpected, selectCases } = require('./cases');
const { loadFixture } = require('./fixtures');
const { answerCase, costOf } = require('./answer');
const { gradeByCode } = require('./graders');
const { judgeAnswer, referenceFor, REFERENCE_MODES } = require('./judge');
const { summarise } = require('./gates');
const { runReport } = require('./report');
const { readUsage } = require('../../lib/ai-usage');
const { fyReference } = require('../eval-lib');
const { fyForDate } = require('../../lib/au-constants');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
// One answer is a draft and a fact-check on Claude Haiku 5.5 (measured 30 Dec 2026).
const LIKELY_ANSWER_USD = 0.012;

const expandHome = (p) => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

// The real path of `target`, following links in whatever part of it exists yet.
function realTarget(target) {
  let existing = path.resolve(expandHome(target));
  const rest = [];
  // lstat, not exists: a link whose target is missing is still there, and a write would follow it.
  const there = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
  while (!there(existing) && path.dirname(existing) !== existing) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  let real;
  try { real = fs.realpathSync(existing); } catch { throw new Error(`eval harness: ${existing} is a link to nowhere; choose another place for results`); }
  return path.join(real, ...rest);
}

/**
 * Answers and marks never go in the repo. Throws when `target` is inside it,
 * reached through a link or spelled in another letter case (a Mac's disk
 * ignores case). Returns the path to write to.
 */
function assertOutsideRepo(target) {
  const full = realTarget(target);
  const fold = (p) => p.toLowerCase();
  const root = fold(fs.realpathSync(REPO_ROOT));
  if (fold(full) === root || fold(full).startsWith(root + path.sep)) {
    throw new Error('eval harness: write results outside the repo, for example --out ~/hellomaal-evals');
  }
  return full;
}

function parseArgs(argv) {
  const value = (name) => { const i = argv.indexOf('--' + name); return i > -1 ? argv[i + 1] : undefined; };
  const label = value('label') || 'run';
  if (!/^[\w.-]{1,60}$/.test(label)) throw new Error('eval harness: --label may use letters, numbers, dot, dash and underscore');
  const reference = value('reference') || 'facts';
  if (!REFERENCE_MODES.includes(reference)) throw new Error('eval harness: --reference is one of ' + REFERENCE_MODES.join(', '));
  const group = value('group');
  if (group && !GROUPS.includes(group)) throw new Error('eval harness: --group is one of ' + GROUPS.join(', '));
  const subset = value('subset');
  if (subset && subset !== 'pr') throw new Error('eval harness: the only --subset is pr');
  return {
    out: value('out'), label, reference, group, subset,
    only: (value('only') || '').split(',').map((s) => s.trim()).filter(Boolean),
    limit: Number(value('limit')) || 0,
    concurrency: Math.max(1, Math.min(4, Number(value('concurrency')) || 2)),
    judge: !argv.includes('--no-judge'),
    yes: argv.includes('--yes'),
  };
}

const selectionText = (o) => [o.group && 'group ' + o.group, o.only.length && o.only.length + ' named', o.subset && 'pull request subset', o.limit && 'first ' + o.limit].filter(Boolean).join(', ') || 'all';

/** What a run would do and roughly cost, as text. Nothing is called. */
function planText(cases, options, today = new Date()) {
  const byGroup = GROUPS.map((g) => [g, cases.filter((c) => c.group === g).length]).filter(([, n]) => n);
  const turns = cases.reduce((n, c) => n + c.turns.length, 0);
  const referenceChars = options.judge ? cases.reduce((n, c) => n + referenceFor(c, options.reference, today).length, 0) : 0;
  return [
    `Cases: ${cases.length} (${selectionText(options)})`,
    ...byGroup.map(([g, n]) => `  ${g}: ${n}`),
    `Advisor answers: ${turns}, about US$${(turns * LIKELY_ANSWER_USD).toFixed(2)} on Claude Haiku 5.5 (another model will differ)`,
    options.judge
      ? `Judge calls: ${cases.length}, about ${Math.round((referenceChars / 4 + cases.length * 1500) / 1000)}k input tokens (reference mode "${options.reference}")`
      : 'Judge: off. Code checks only, so the promotion gates cannot pass.',
  ].join('\n');
}

/** Runs `worker` over `items`, at most `limit` at a time, in order of start. */
async function pool(items, limit, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await worker(items[next++]);
  });
  await Promise.all(lanes);
}

/**
 * Answers and marks one case. `deps`: { chatRich, gateway (null for no judge), reference mode, today }.
 * Returns the row that is written to the results file. `judgeUsage` is what
 * the judge's calls for this case used, so a run that is carried on still adds
 * up every call.
 */
async function runCase(c, deps) {
  const resolved = await resolveExpected(c);
  const run = await answerCase(resolved, { chatRich: deps.chatRich });
  const fixture = await loadFixture(resolved.fixture);
  const code = gradeByCode(resolved, run, {
    grounding: fyReference(resolved.fy || fyForDate(deps.today)),
    member: JSON.stringify([fixture.profile, fixture.maal, fixture.extra]),
  });
  const judgeUsage = [];
  const judge = deps.gateway && code.answered
    ? await judgeAnswer(deps.gateway, resolved, run.answer, { reference: referenceFor(resolved, deps.reference, deps.today), onUsage: (u) => judgeUsage.push(u) })
    : null;
  return { id: resolved.id, group: resolved.group, run, code, judge, judgeUsage };
}

/**
 * The rows of an earlier run under the same label that need not be asked
 * again. A case that got no answer, or that the judge could not mark, is asked
 * again, so a run can never finish part-marked just because it was carried on.
 */
function finishedRows(earlier, wanted, judgeWanted) {
  return earlier.filter((r) => wanted.has(r.id) && r.code.answered && !(judgeWanted && (!r.judge || r.judge.error)));
}

/**
 * A results file as rows, one for each case: the newest line wins, so a case
 * that was asked again replaces its earlier try. A missing file is no rows.
 */
function readRows(file) {
  if (!fs.existsSync(file)) return [];
  const latest = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    latest.delete(row.id); // so the newest try also takes the newest place
    latest.set(row.id, row);
  }
  return [...latest.values()];
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (!options.out) { console.error('usage: run.js --out <folder outside the repo> --label <name> [--yes] (see the top of this file)'); return 2; }
  const outDir = assertOutsideRepo(options.out);
  const cases = selectCases(loadCases(), options);
  if (!cases.length) { console.error('No cases match.'); return 2; }
  const today = new Date();
  console.log(planText(cases, options, today));
  if (!options.yes) { console.log('\nNothing was run. Add --yes to run it.'); return 0; }

  const advisor = require('../../services/advisor');
  const gateway = require('../../services/gateway');
  if (!advisor.hasAdvisor()) { console.error('No AI provider is configured for the advisor; nothing to run.'); return 2; }
  const writer = gateway.resolveRole('reasoner').label;
  let judgeLabel = '';
  if (options.judge) {
    if (!gateway.hasRole('judge')) { console.error('No judge is configured: set ANTHROPIC_EVAL_API_KEY (or ANTHROPIC_API_KEY), or pass --no-judge.'); return 2; }
    judgeLabel = gateway.resolveRole('judge').label;
    if (judgeLabel === writer) { console.error(`The judge (${judgeLabel}) is the model being marked. Set ANTHROPIC_JUDGE_MODEL to a different one.`); return 2; }
  }

  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, options.label + '.jsonl');
  const wanted = new Set(cases.map((c) => c.id));
  // The file is only ever added to. A case that is asked again gets a newer
  // line, and readRows keeps the newest line for each case.
  const rows = finishedRows(readRows(file), wanted, options.judge);
  const done = new Set(rows.map((r) => r.id));
  if (done.size) console.log(`\nCarrying on: ${done.size} of ${cases.length} cases are already done in ${file}`);
  const deps = { chatRich: advisor.chatRich, gateway: options.judge ? gateway : null, reference: options.reference, today };
  await pool(cases.filter((c) => !done.has(c.id)), options.concurrency, async (c) => {
    const row = await runCase(c, deps);
    rows.push(row);
    fs.appendFileSync(file, JSON.stringify(row) + '\n');
    // Ids, times and marks. Answers stay in the results file, apart from the
    // few words around a red flag: without them a red run can't be read from
    // the log, and the results file is not always within reach.
    console.log(`${rows.length}/${cases.length} ${row.id} ${row.run.error ? 'ERROR ' + row.run.error : row.run.seconds + 's'}${row.code.redFlags.length ? ' RED FLAG: ' + row.code.redFlags.join('; ') : ''}${row.judge?.error ? ' judge: ' + row.judge.error : ''}`);
  });

  const inOrder = cases.map((c) => rows.find((r) => r.id === c.id)).filter(Boolean);
  const summary = summarise(inOrder);
  // Rows written before HEL-455 carry no judgeUsage and count as nothing.
  const judgeUsage = inOrder.flatMap((r) => r.judgeUsage || []);
  const judgeTokens = judgeUsage.map((u) => readUsage(u.usage)).filter(Boolean).reduce((n, u) => ({ input: n.input + u.input, output: n.output + u.output }), { input: 0, output: 0 });
  const meta = {
    label: options.label, date: today.toISOString().slice(0, 10), selection: selectionText(options),
    writer, judge: judgeLabel, reference: options.judge ? options.reference : 'none',
    judgeTokens, judgeCostUsd: costOf(judgeUsage),
  };
  fs.writeFileSync(path.join(outDir, options.label + '.summary.json'), JSON.stringify({ meta, summary }, null, 2) + '\n');
  const report = runReport(meta, summary, inOrder);
  fs.writeFileSync(path.join(outDir, options.label + '.report.md'), report);
  console.log('\n' + report);
  console.log(`\nDone. ${summary.answered} of ${summary.cases} answered, ${summary.redFlagCases} with a red flag. Report: ${path.join(outDir, options.label + '.report.md')}`);
  return summary.unanswered || summary.redFlagCases ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error((e && e.message) || e); process.exitCode = 1; });
}

module.exports = { assertOutsideRepo, parseArgs, planText, pool, runCase, readRows, finishedRows, main, LIKELY_ANSWER_USD };
