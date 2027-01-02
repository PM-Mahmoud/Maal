'use strict';
// What the eval harness workflow runs for each trigger (evals/harness/ci-plan.js,
// HEL-455), and that the workflow file keeps the rules it depends on.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WATCHED, WEEKLY_UTC_DAY, plan, changedLately, main } = require('../evals/harness/ci-plan');
const { parseArgs } = require('../evals/harness/run');

const WORKFLOW = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'eval-harness.yml'), 'utf8');
const base = { hasKey: true, utcDay: 3, changedLately: false, sha: '0123456789abcdef', runNumber: '42', date: '2027-01-06' };

test('without the eval key nothing runs, whatever the trigger', () => {
  for (const event of ['push', 'schedule', 'workflow_dispatch']) {
    const result = plan({ ...base, event, hasKey: false, changedLately: true, utcDay: WEEKLY_UTC_DAY });
    assert.strictEqual(result.run, false);
    assert.match(result.why, /ANTHROPIC_EVAL_API_KEY/);
  }
});

test('a push runs the 40-case spread with code checks only', () => {
  const result = plan({ ...base, event: 'push' });
  assert.deepStrictEqual(
    { run: result.run, selection: result.selection, judge: result.judge, label: result.label, args: result.args },
    { run: true, selection: 'pr', judge: false, label: 'push-012345678', args: '--subset pr --no-judge' },
  );
});

test('a quiet night is skipped', () => {
  const result = plan({ ...base, event: 'schedule' });
  assert.strictEqual(result.run, false);
  assert.match(result.why, /no watched file changed/);
});

test('a night after a watched change runs the whole set with the judge', () => {
  const result = plan({ ...base, event: 'schedule', changedLately: true });
  assert.deepStrictEqual(
    { run: result.run, selection: result.selection, judge: result.judge, label: result.label, args: result.args },
    { run: true, selection: 'full', judge: true, label: 'nightly-2027-01-06', args: '' },
  );
});

test('the weekly night runs even when nothing changed', () => {
  const result = plan({ ...base, event: 'schedule', utcDay: WEEKLY_UTC_DAY });
  assert.strictEqual(result.run, true);
  assert.strictEqual(result.selection, 'full');
  assert.strictEqual(result.judge, true);
  assert.match(result.why, /weekly/);
});

test('a run started by hand takes the person\'s selection and label, with the judge', () => {
  const named = plan({ ...base, event: 'workflow_dispatch', selection: 'pr', label: ' haiku-5-5-baseline ' });
  assert.deepStrictEqual(
    { selection: named.selection, judge: named.judge, label: named.label, args: named.args },
    { selection: 'pr', judge: true, label: 'haiku-5-5-baseline', args: '--subset pr' },
  );
  const plain = plan({ ...base, event: 'workflow_dispatch', selection: '', label: '' });
  assert.deepStrictEqual({ selection: plain.selection, label: plain.label, args: plain.args }, { selection: 'full', label: 'manual-42', args: '' });
});

test('a label or selection that could carry shell text is refused', () => {
  for (const label of ['a b', 'x; rm -rf .', '$(id)', '../up', 'a'.repeat(61), '--no-judge x']) {
    assert.throws(() => plan({ ...base, event: 'workflow_dispatch', selection: 'full', label }), /label/);
  }
  assert.throws(() => plan({ ...base, event: 'workflow_dispatch', selection: 'full --only x', label: 'ok' }), /selection/);
  assert.throws(() => plan({ ...base, event: 'pull_request' }), /no plan/);
});

test('every planned run is one run.js accepts', () => {
  const plans = [
    plan({ ...base, event: 'push' }),
    plan({ ...base, event: 'schedule', changedLately: true }),
    plan({ ...base, event: 'workflow_dispatch', selection: 'pr', label: 'haiku-5-5-baseline' }),
  ];
  for (const p of plans) {
    const options = parseArgs(['--out', '/tmp/x', '--label', p.label, ...p.args.split(' ').filter(Boolean), '--yes']);
    assert.strictEqual(options.label, p.label);
    assert.strictEqual(options.judge, p.judge);
    assert.strictEqual(options.subset, p.selection === 'pr' ? 'pr' : undefined);
  }
});

test('changedLately asks git about the watched paths only, and reads an empty answer as no change', () => {
  const calls = [];
  const git = (answer) => (command, args) => { calls.push([command, ...args]); return answer; };
  assert.strictEqual(changedLately(git('abc123\n')), true);
  assert.strictEqual(changedLately(git('\n')), false);
  const args = calls[0];
  assert.deepStrictEqual(args.slice(0, 4), ['git', 'log', '-1', '--since=25 hours ago']);
  assert.deepStrictEqual(args.slice(args.indexOf('--') + 1), WATCHED.map((p) => ':(glob)' + p));
});

test('changedLately runs against this repository\'s history', () => {
  // The answer depends on the day; this proves git accepts the path patterns.
  assert.strictEqual(typeof changedLately(execFileSync), 'boolean');
});

test('main prints the outputs the workflow reads', () => {
  const lines = [];
  const realLog = console.log;
  const realError = console.error;
  console.log = (text) => lines.push(text);
  console.error = () => {};
  try {
    main({ GITHUB_EVENT_NAME: 'workflow_dispatch', HAS_EVAL_KEY: 'true', INPUT_SELECTION: 'full', INPUT_LABEL: 'haiku-5-5-baseline', GITHUB_RUN_NUMBER: '7' }, new Date('2027-01-06T17:00:00Z'));
    main({ GITHUB_EVENT_NAME: 'push', HAS_EVAL_KEY: 'false', GITHUB_SHA: 'abc' }, new Date('2027-01-06T17:00:00Z'));
  } finally {
    console.log = realLog;
    console.error = realError;
  }
  assert.strictEqual(lines[0], 'run=true\nselection=full\nlabel=haiku-5-5-baseline\nargs=');
  assert.strictEqual(lines[1], 'run=false\nselection=\nlabel=\nargs=');
});

test('the workflow watches the same paths as ci-plan.js', () => {
  const block = WORKFLOW.match(/\n {4}paths:\n((?: {6}- .*\n)+)/);
  assert.ok(block, 'the workflow has a push paths list');
  const paths = block[1].trim().split('\n').map((line) => line.trim().replace(/^- /, '').replace(/^'(.*)'$/, '$1'));
  assert.deepStrictEqual(paths, WATCHED);
});

test('the workflow never runs for a pull request, and reads the key only from the secret', () => {
  const code = WORKFLOW.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(code, /pull_request/);
  const on = code.slice(code.indexOf('\non:'), code.indexOf('\npermissions:'));
  assert.deepStrictEqual([...on.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]), ['schedule', 'push', 'workflow_dispatch']);
  assert.match(on, /branches: \[main\]/);
  assert.match(code, /permissions:\n {2}contents: read\n/);
  assert.match(code, /persist-credentials: false/);
  // Inputs reach the shell through ci-plan.js only: an expression may sit in a
  // step's settings, never in the text of a command.
  for (const line of code.split('\n').filter((l) => l.includes('${{'))) {
    const key = (line.match(/^\s*(?:- )?([\w-]+):/) || [])[1];
    assert.ok(key && key !== 'run', 'an expression inside a command: ' + line.trim());
  }
  assert.match(code, /ANTHROPIC_EVAL_API_KEY: \$\{\{ secrets\.ANTHROPIC_EVAL_API_KEY \}\}/);
  assert.doesNotMatch(code, /AZURE_|sk-ant-/);
});

test('the workflow keeps results out of the repository', () => {
  assert.match(WORKFLOW, /--out "\$RUNNER_TEMP\/eval-harness"/);
  assert.match(WORKFLOW, /path: \$\{\{ runner\.temp \}\}\/eval-harness\//);
});
