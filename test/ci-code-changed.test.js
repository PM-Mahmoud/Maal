'use strict';
// scripts/ci-code-changed.sh decides whether CI runs the full checks on a PR.
// A wrong "false" would skip the tests on a required check, so it fails closed.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');

const script = path.join(__dirname, '..', 'scripts', 'ci-code-changed.sh');
const codeChanged = (files) => {
  const result = spawnSync('bash', [script], { input: files.join('\n'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
};

test('docs-only changes do not need the full checks', () => {
  assert.equal(codeChanged(['README.md']), 'false');
  assert.equal(codeChanged(['docs/harness/DECISIONS.md', 'docs/security/plan.png', 'CLAUDE.md']), 'false');
  assert.equal(codeChanged(['notes/brief.docx', 'help-site/README.md']), 'false');
});

test('any code, config or served content needs the full checks', () => {
  assert.equal(codeChanged(['server.js']), 'true');
  assert.equal(codeChanged(['README.md', 'lib/membership.js']), 'true');
  assert.equal(codeChanged(['.github/workflows/ci.yml']), 'true');
  assert.equal(codeChanged(['package.json']), 'true');
  // content/ is served by the app, Markdown included.
  assert.equal(codeChanged(['content/learn/super.md']), 'true');
  assert.equal(codeChanged(['docs.js']), 'true');
  assert.equal(codeChanged(['src/docs/readme.txt']), 'true');
});

test('unsure means run: an empty list or a blank path counts as code', () => {
  assert.equal(codeChanged([]), 'true');
  assert.equal(codeChanged(['README.md', '', 'docs/a.md']), 'true');
});
