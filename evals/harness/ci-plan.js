'use strict';
// evals/harness/ci-plan.js (HEL-455)
// Decides what .github/workflows/eval-harness.yml runs, so the rule is in one
// tested place instead of in shell inside the workflow. It prints `name=value`
// lines for $GITHUB_OUTPUT and says why on stderr. It calls no model.
//
//   a push to main that touches WATCHED   the 40-case spread, code checks only
//   the nightly timer                     the whole set with the judge, but only
//                                         when WATCHED changed in the last day,
//                                         or it is the weekly night
//   "Run workflow" in the Actions tab     what the person picked
//
// A judged run of the whole set is the dear one (over 2 million judge input
// tokens), which is why a quiet night is skipped and a push is not judged.
// Covered by test/advisor-eval-ci-plan.test.js.

const { execFileSync } = require('node:child_process');

// The files whose change can move an answer. The workflow's `paths` list must
// be the same list: the test compares them.
const WATCHED = [
  'services/advisor*.js',
  'services/gateway.js',
  'services/grounding.js',
  'services/embeddings.js',
  'services/research.js',
  'lib/advisor-*.js',
  'lib/au-constants.js',
  'lib/figure-check.js',
  'lib/tax.js',
  'lib/pii.js',
  'shared/au-constants.json',
  'scripts/compare-advisor.js',
  'evals/cases.json',
  'evals/eval-lib.js',
  'evals/benchmark/**',
  'evals/golden/**',
  'evals/harness/**',
  '.github/workflows/eval-harness.yml',
];

// The timer fires at 17:17 UTC, which is after 1 am in Perth the next day (and
// after 3 am or 4 am in Sydney). Sunday in UTC is therefore Monday morning in
// Australia.
const WEEKLY_UTC_DAY = 0;
const SELECTIONS = ['full', 'pr'];
// run.js --label's rule, and it must not start like a flag: run.js would read
// a label of --no-judge as the flag.
const LABEL = /^[A-Za-z0-9][\w.-]{0,59}$/;

/**
 * What to run. `input`: { event, selection, label, hasKey, utcDay (0 is
 * Sunday), changedLately, sha, runNumber, date (YYYY-MM-DD) }.
 * Returns { run, why } and, when run is true, { selection, judge, label, args }.
 */
function plan(input) {
  const { event, hasKey, utcDay, changedLately, sha = '', runNumber = '', date = '' } = input;
  // A fork, or a repository whose key was taken away, has nothing to run with.
  if (!hasKey) return { run: false, why: 'the ANTHROPIC_EVAL_API_KEY secret is not set' };
  const ready = (selection, judge, label, why) => {
    if (!LABEL.test(label)) throw new Error('eval harness: a label starts with a letter or number and may use letters, numbers, dot, dash and underscore, up to 60');
    const args = [selection === 'pr' ? '--subset pr' : '', judge ? '' : '--no-judge'].filter(Boolean).join(' ');
    return { run: true, why, selection, judge, label, args };
  };
  if (event === 'push') return ready('pr', false, 'push-' + String(sha).slice(0, 9), 'a watched file changed on main');
  if (event === 'workflow_dispatch') {
    const selection = input.selection || 'full';
    if (!SELECTIONS.includes(selection)) throw new Error('eval harness: selection is one of ' + SELECTIONS.join(', '));
    return ready(selection, true, (input.label || '').trim() || 'manual-' + runNumber, 'started by hand');
  }
  if (event === 'schedule') {
    const weekly = utcDay === WEEKLY_UTC_DAY;
    if (!weekly && !changedLately) return { run: false, why: 'no watched file changed in the last day, and it is not the weekly night' };
    return ready('full', true, 'nightly-' + date, weekly ? 'the weekly night' : 'a watched file changed in the last day');
  }
  throw new Error('eval harness: no plan for the event "' + event + '"');
}

// The timer can start late, so the window is longer than a day. A change in
// the overlap is run on two nights, which costs a run and loses nothing.
const WINDOW = '27 hours ago';

/**
 * True when a commit reached main inside WINDOW and touched a watched file.
 * --first-parent: a pull request merged with a merge commit counts from when
 * it was merged, not from when its own commits were written. Needs the
 * history (fetch-depth: 0).
 */
function changedLately(git = execFileSync) {
  const out = git('git', ['log', '-1', '--first-parent', '--since=' + WINDOW, '--format=%H', '--', ...WATCHED.map((p) => ':(glob)' + p)], { encoding: 'utf8' });
  return out.trim().length > 0;
}

function main(env = process.env, now = new Date(), git = execFileSync) {
  const event = env.GITHUB_EVENT_NAME;
  const result = plan({
    event,
    selection: env.INPUT_SELECTION,
    label: env.INPUT_LABEL,
    hasKey: env.HAS_EVAL_KEY === 'true',
    utcDay: now.getUTCDay(),
    changedLately: event === 'schedule' && env.HAS_EVAL_KEY === 'true' ? changedLately(git) : false,
    sha: env.GITHUB_SHA,
    runNumber: env.GITHUB_RUN_NUMBER,
    date: now.toISOString().slice(0, 10),
  });
  console.error((result.run ? 'Running' : 'Not running') + ': ' + result.why + '.');
  const lines = { run: String(result.run), selection: result.selection || '', label: result.label || '', args: result.args || '' };
  console.log(Object.entries(lines).map(([name, value]) => `${name}=${value}`).join('\n'));
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(); } catch (e) { console.error((e && e.message) || e); process.exitCode = 2; }
}

module.exports = { WATCHED, WEEKLY_UTC_DAY, WINDOW, plan, changedLately, main };
