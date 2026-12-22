'use strict';
// The plugin that carries the agent guard into cloud threads. Each case runs
// the hook as Claude Code does: JSON on stdin, exit 2 to block.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const PLUGIN = path.join(ROOT, 'tools', 'maal-guard-plugin');

function setup(t, { loop = false, name = 'maal' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // The plugin as the build script lays it out.
  const scripts = path.join(dir, 'plugin');
  fs.mkdirSync(scripts);
  fs.copyFileSync(path.join(PLUGIN, 'scripts', 'cloud-guard.js'), path.join(scripts, 'cloud-guard.js'));
  fs.copyFileSync(path.join(ROOT, '.claude', 'guards', 'agent-guard.js'), path.join(scripts, 'agent-guard.js'));
  // A session that starts in home/ and clones the repository to home/maal.
  const home = path.join(dir, 'home');
  const repo = path.join(home, 'maal');
  fs.mkdirSync(path.join(repo, '.claude', 'guards'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'client'));
  fs.writeFileSync(path.join(repo, '.claude', 'guards', 'agent-guard.js'), '');
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name }));
  spawnSync('git', ['init', '-q', '-b', 'hel-1-example'], { cwd: repo });
  spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: repo });
  if (loop) fs.writeFileSync(path.join(repo, '.claude', 'loop-mode'), '');
  const env = { ...process.env, CLAUDE_PROJECT_DIR: home };
  delete env.MAAL_AGENT_LOOP;
  const run = (tool, input, cwd = home) => spawnSync('node', [path.join(scripts, 'cloud-guard.js')], {
    input: JSON.stringify({ tool_name: tool, tool_input: input, cwd }), env, encoding: 'utf8',
  });
  return { home, repo, run };
}

const MERGE = { command: 'gh api -X PUT repos/PM-Mahmoud/Maal/pulls/1/merge' };

test('the always-on rules apply from the start folder, the checkout and a folder inside it', (t) => {
  const { home, repo, run } = setup(t);
  for (const cwd of [home, repo, path.join(repo, 'client')]) {
    const result = run('Bash', { command: 'git restore some-file' }, cwd);
    assert.equal(result.status, 2, cwd);
    assert.match(result.stderr, /BLOCKED by the Maal agent guard/);
    assert.equal(run('Bash', { command: 'git status' }, cwd).status, 0);
  }
});

test('loop mode adds the human gates, for commands and connector tools', (t) => {
  const { run } = setup(t, { loop: true });
  assert.equal(run('Bash', MERGE).status, 2);
  assert.equal(run('Bash', { command: 'wrangler --version' }).status, 2, 'the probe in the agent-loop skill');
  assert.equal(run('mcp__Stripe__stripe_api_write', {}).status, 2);
  assert.equal(run('mcp__Linear__UpdateIssue', {}).status, 0);
});

test('in loop mode a push of HEAD uses the branch of the checkout, not of the start folder', (t) => {
  const { run } = setup(t, { loop: true });
  assert.equal(run('Bash', { command: 'git push -u origin HEAD' }).status, 0);
  assert.equal(run('Bash', { command: 'git push origin other-branch' }).status, 2);
});

test('the branch comes from the folder the command names, then the session folder', (t) => {
  const { home, run } = setup(t, { loop: true });
  const other = path.join(home, 'other');
  fs.mkdirSync(other);
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: other });
  spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false',
    'commit', '-q', '--allow-empty', '-m', 'base'], { cwd: other });
  assert.equal(run('Bash', { command: 'cd other && git push origin HEAD' }).status, 2);
  assert.equal(run('Bash', { command: 'git push origin HEAD' }, other).status, 2);
  assert.equal(run('Bash', { command: 'cd maal && git push origin HEAD' }).status, 0);
  assert.equal(run('Bash', { command: `cd "${path.join(home, 'maal')}" && git push origin HEAD` }, other).status, 0);
});

test('outside loop mode a merge is left to the person and auto mode', (t) => {
  const { run } = setup(t);
  assert.equal(run('Bash', MERGE).status, 0);
  assert.equal(run('mcp__Stripe__stripe_api_write', {}).status, 0);
});

test('a session without a Maal checkout is unaffected', (t) => {
  const { run } = setup(t, { loop: true, name: 'another-app' });
  assert.equal(run('Bash', { command: 'git restore some-file' }).status, 0);
  assert.equal(run('Bash', MERGE).status, 0);
});

test('the plugin hooks the same tools as the repository settings', () => {
  const matchers = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).hooks.PreToolUse.map((h) => h.matcher);
  assert.deepEqual(matchers(path.join(PLUGIN, 'hooks', 'hooks.json')), matchers(path.join(ROOT, '.claude', 'settings.json')));
});
