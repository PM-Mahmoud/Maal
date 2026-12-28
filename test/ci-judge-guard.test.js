'use strict';
// scripts/ci-judge-guard.js fails a PR that weakens the checks that judge it (HEL-304).
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const script = path.join(__dirname, '..', 'scripts', 'ci-judge-guard.js');
const { findProblems, lostTestNames } = require(script);

const TWO = "test('a', () => {});\ntest('b', async () => {});\n";
const ONE = "test('a', () => {});\n";
// Built here so this file does not itself look like it turns tests off.
const off = (word) => ['test', word].join('.') + "('b', () => {});\n";
const changed = (file, before, after, oldPath) => findProblems([{ path: file, oldPath, before, after }]);
const flagged = (problems, pattern) => assert.match(problems.join('\n'), pattern);

test('ordinary changes pass', () => {
  assert.deepEqual(changed('lib/tax.js', 'a', 'b'), []);
  assert.deepEqual(changed('test/a.test.js', ONE, TWO), []);
  assert.deepEqual(changed('test/a.test.js', null, TWO), []);
  assert.deepEqual(changed('test/b.test.js', ONE, ONE, 'test/a.test.js'), []);
  assert.deepEqual(changed('scripts/seed-local.js', 'a', 'b'), []);
});

test('removing a test file or a test case is flagged', () => {
  flagged(changed('test/a.test.js', ONE, null), /test file removed/);
  flagged(changed('test/a.test.js', TWO, ONE), /2 test cases became 1/);
  flagged(changed('test/a.test.js', TWO, ONE + "// test('b', () => {});\n"), /2 test cases became 1/);
  flagged(changed('test/a.test.js', TWO, ONE + "/* test('b', () => {}); */\n"), /2 test cases became 1/);
  flagged(changed('test/a.js', ONE, ONE, 'test/a.test.js'), /does not run as a test/);
});

test('a script-style test file may not lose assertions', () => {
  flagged(changed('test/a.test.js', 'assert.equal(1, 1);\nassert(true);\n', 'assert(true);\n'), /2 assertions became 1/);
  flagged(changed('test/a.test.js', ONE + 'assert(true);\n', ONE), /1 assertions became 0/);
});

test('a test swapped for another in the same file is named for the reviewer', () => {
  const files = [{ path: 'test/a.test.js', before: TWO, after: TWO.replace("'b'", "'c'") }];
  assert.deepEqual(findProblems(files), []);
  assert.deepEqual(lostTestNames(files), ['test/a.test.js: "b"']);
});

test('turning a test off is flagged', () => {
  for (const word of ['skip', 'only', 'todo']) flagged(changed('test/a.test.js', TWO, ONE + off(word)), /adds skip/);
  flagged(changed('test/a.test.js', TWO, 'process.exit(0);\n' + TWO), /early process/);
  flagged(changed('test/a.test.js', TWO, 'if (!process.env.X) { process.exit(0); }\n' + TWO), /early process/);
  assert.deepEqual(changed('test/a.test.js', null, 'if (!process.env.X) process.exit(0);\n' + TWO), []);
  assert.deepEqual(changed('test/a.test.js', TWO, TWO + 'main().then(() => process.exit(0));\n'), []);
  flagged(changed('test/a.test.js', TWO, 'const skip = true;\n' + TWO.replace("'b', ", "'b', { " + 'skip }, ')), /adds a skip condition/);
  flagged(changed('test/a.test.js', null, off('skip')), /adds skip/);
  flagged(changed('test/a.test.js', TWO, TWO.replace("'b', ", "'b', { skip" + ': true }, ')), /adds skip/);
  const conditional = TWO.replace("'b', ", "'b', { skip" + ': !process.env.X }, ');
  flagged(changed('test/a.test.js', TWO, conditional), /adds a skip condition/);
  // A new database test may skip itself where there is no database.
  assert.deepEqual(changed('test/a.test.js', null, conditional), []);
});

test('the files that define the checks are flagged, also when moved', () => {
  for (const file of ['.github/workflows/ci.yml', '.github/CODEOWNERS', '.claude/guards/agent-guard.js', '.claude/settings.json',
    'scripts/check.sh', 'scripts/check-test-chain.js', 'scripts/ci-judge-guard.js', 'scripts/smoke-known-failures.json', 'evals/run-evals.js', 'client/tsconfig.json']) {
    flagged(changed(file, 'a', 'b'), /decides what passes/);
    flagged(changed('docs/old.txt', 'a', 'a', file), /decides what passes/);
  }
  assert.deepEqual(changed('.claude/skills/verify/SKILL.md', 'a', 'b'), []);
});

test('package.json may not stop running a test', () => {
  const pkg = (command) => JSON.stringify({ scripts: { test: command, start: 'node server.js' } });
  const both = 'node test/a.test.js && node test/b.test.js';
  assert.deepEqual(changed('package.json', pkg(both), pkg(both + ' && node test/c.test.js')), []);
  flagged(changed('package.json', pkg(both), pkg('node test/a.test.js')), /no longer runs test\/b\.test\.js/);
  assert.deepEqual(changed('package.json', pkg(both), pkg('node --test test/a.test.js test/b.test.js')), []);
  for (const command of [both + ' || true', both.replace('&&', ';'), both.replace('&&', '&'), both.replaceAll('node', 'echo'),
    both.replaceAll('node', 'node --check'), 'node test/a.test.js test/b.test.js', 'node --test --test-name-pattern=x test/a.test.js test/b.test.js']) {
    flagged(changed('package.json', pkg(both), pkg(command)), /no longer runs test/);
  }
  const smoke = (command) => JSON.stringify({ scripts: { 'test:route-smoke': command } });
  flagged(changed('package.json', smoke('node scripts/smoke-routes.mjs'), smoke('true')), /"test:route-smoke" changed/);
  const types = (command) => JSON.stringify({ scripts: { typecheck: command, build: command } });
  flagged(changed('client/package.json', types('tsc --noEmit'), types('true')), /"typecheck" changed/);
  flagged(changed('package.json', pkg(both), '{'), /could not be read/);
});

test('an eval case may be added but not removed', () => {
  const cases = (...ids) => JSON.stringify(ids.map((id) => ({ id })));
  assert.deepEqual(changed('evals/cases.json', cases('a'), cases('a', 'b')), []);
  flagged(changed('evals/cases.json', cases('a', 'b'), cases('a')), /removes b/);
});

test('in a real repository: a PR that deletes a test fails, and passes with the label', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-guard-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
  const run = (env) => spawnSync(process.execPath, [script], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, BASE_REF: 'main', HEAD_REF: 'pr', JUDGE_CHANGE_APPROVED: 'false', ...env },
  });
  try {
    git('init', '-q', '-b', 'main');
    fs.mkdirSync(path.join(dir, 'test'));
    fs.writeFileSync(path.join(dir, 'test', 'a.test.js'), TWO);
    fs.writeFileSync(path.join(dir, 'app.js'), '1\n');
    git('add', '.'); git('commit', '-qm', 'base'); git('checkout', '-qb', 'pr');
    fs.writeFileSync(path.join(dir, 'app.js'), '2\n');
    git('commit', '-qam', 'code only');
    assert.equal(run().status, 0);

    fs.rmSync(path.join(dir, 'test', 'a.test.js'));
    git('commit', '-qam', 'delete the test');
    const failed = run();
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /test\/a\.test\.js: test file removed/);
    assert.equal(run({ JUDGE_CHANGE_APPROVED: 'true' }).status, 0);
    // A commit it cannot read is a failure, never a pass.
    assert.notEqual(run({ HEAD_REF: 'missing' }).status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the workflow takes the check from main and never checks out the PR', () => {
  const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'judge-guard.yml'), 'utf8');
  assert.match(workflow, /^ {2}pull_request_target:/m);
  assert.deepEqual(workflow.match(/^\s+ref: .*$/gm).map((line) => line.trim()), ['ref: main']);
  assert.doesNotMatch(workflow, /npm |git checkout|secrets\./);
});
