'use strict';
// Stop hook (.claude/guards/on-stop.sh): a turn that changed code cannot end
// until scripts/check.sh passes. Each test builds a small throwaway git
// repository with a fake check.sh, so the real checks never run here.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const hookPath = path.join(__dirname, '..', '.claude', 'guards', 'on-stop.sh');

// Git exports GIT_DIR and friends to hooks. If this suite ever runs from one,
// those would point the throwaway repositories at the real checkout.
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: cleanEnv });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

// A repository whose origin/main is its first commit, with a check.sh that
// passes or fails depending on the content of the file "result".
function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maal-stop-hook-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.writeFileSync(path.join(dir, 'scripts', 'check.sh'),
    '#!/usr/bin/env bash\necho ran >> check-runs.txt\necho "detail from the check"\n[ "$(cat result 2>/dev/null)" = pass ]\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'check-runs.txt\nresult\n');
  fs.writeFileSync(path.join(dir, 'app.js'), '// app\n');
  fs.writeFileSync(path.join(dir, 'README.md'), 'readme\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return dir;
}

function runHook(dir) {
  return spawnSync('bash', [hookPath], {
    cwd: dir,
    encoding: 'utf8',
    input: '{}',
    env: { ...cleanEnv, CLAUDE_PROJECT_DIR: dir },
  });
}

const runs = (dir) => {
  try { return fs.readFileSync(path.join(dir, 'check-runs.txt'), 'utf8').trim().split('\n').length; } catch { return 0; }
};

test('no code change: the turn ends and the checks do not run', (t) => {
  const dir = makeRepo(t);
  assert.equal(runHook(dir).status, 0);
  fs.writeFileSync(path.join(dir, 'README.md'), 'readme, edited\n');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'note.txt'), 'note\n');
  assert.equal(runHook(dir).status, 0);
  assert.equal(runs(dir), 0);
});

test('code changed and checks fail: exit 2 with the failure on stderr', (t) => {
  const dir = makeRepo(t);
  fs.writeFileSync(path.join(dir, 'app.js'), '// app, edited\n');
  fs.writeFileSync(path.join(dir, 'result'), 'fail');
  const result = runHook(dir);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /scripts\/check\.sh failed/);
  assert.match(result.stderr, /detail from the check/);
  assert.equal(runs(dir), 1);
});

test('code changed and checks pass: exit 0, and the same state is not checked twice', (t) => {
  const dir = makeRepo(t);
  fs.writeFileSync(path.join(dir, 'app.js'), '// app, edited\n');
  fs.writeFileSync(path.join(dir, 'result'), 'pass');
  assert.equal(runHook(dir).status, 0);
  assert.equal(runHook(dir).status, 0);
  assert.equal(runs(dir), 1);
  // A further edit is a new state, so the checks run again.
  fs.writeFileSync(path.join(dir, 'app.js'), '// app, edited twice\n');
  assert.equal(runHook(dir).status, 0);
  assert.equal(runs(dir), 2);
});

test('editing a new, untracked file is a new state, so the checks run again', (t) => {
  const dir = makeRepo(t);
  fs.writeFileSync(path.join(dir, 'new.js'), '// new\n');
  fs.writeFileSync(path.join(dir, 'result'), 'pass');
  assert.equal(runHook(dir).status, 0);
  assert.equal(runs(dir), 1);
  fs.writeFileSync(path.join(dir, 'new.js'), '// new, edited\n');
  fs.writeFileSync(path.join(dir, 'result'), 'fail');
  assert.equal(runHook(dir).status, 2);
  assert.equal(runs(dir), 2);
});

test('a committed change on a branch is still checked', (t) => {
  const dir = makeRepo(t);
  git(dir, 'checkout', '-q', '-b', 'hel-1-example');
  fs.writeFileSync(path.join(dir, 'app.js'), '// app, edited\n');
  git(dir, 'commit', '-q', '-am', 'change');
  fs.writeFileSync(path.join(dir, 'result'), 'fail');
  assert.equal(runHook(dir).status, 2);
});

test('after three failed tries the turn ends with a visible message', (t) => {
  const dir = makeRepo(t);
  fs.writeFileSync(path.join(dir, 'app.js'), '// app, edited\n');
  fs.writeFileSync(path.join(dir, 'result'), 'fail');
  assert.equal(runHook(dir).status, 2);
  assert.equal(runHook(dir).status, 2);
  const third = runHook(dir);
  assert.equal(third.status, 0);
  assert.match(JSON.parse(third.stdout).systemMessage, /still failing after three tries/);
  // The count starts again afterwards.
  assert.equal(runHook(dir).status, 2);
});

test('settings.json wires the Stop hook and the deny rules for irreversible commands', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.claude', 'settings.json'), 'utf8'));
  const stop = settings.hooks.Stop.flatMap((entry) => entry.hooks.map((hook) => hook.command));
  assert.ok(stop.some((command) => command.includes('.claude/guards/on-stop.sh')));
  for (const rule of ['Bash(git * --hard*)', 'Bash(git clean *)', 'Bash(git checkout -- *)',
    'Bash(git checkout .)', 'Bash(git checkout * .)', 'Bash(git stash clear*)',
    'Bash(git stash drop *)', 'Bash(gh pr merge *)', 'Bash(gh api *merge*)', 'Bash(gh api *Merge*)', 'Read(./.env)']) {
    assert.ok(settings.permissions.deny.includes(rule), `missing deny rule: ${rule}`);
  }
  // `git restore` is judged by the guard instead, so that `--staged` (unstage only) still works.
  assert.ok(!settings.permissions.deny.some((rule) => rule.startsWith('Bash(git restore')));
});
