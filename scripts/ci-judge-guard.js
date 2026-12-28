#!/usr/bin/env node
'use strict';
// scripts/ci-judge-guard.js (HEL-304)
// The agent that writes the code must not be able to weaken the check that
// judges it. This fails a PR that
//   - removes a test file, a test case or an eval case, or takes a test file
//     out of an npm script,
//   - adds .skip / .only / .todo / xit to a test,
//   - changes the files that define the checks (JUDGE_FILES),
// unless Mahmoud has put the `judge-change-approved` label on it.
//
// .github/workflows/judge-guard.yml runs the copy of this file on `main`, never
// the PR's own, and only reads the PR through git: nothing from it is executed.
//
// It does not see an assertion that was only loosened. That is for the reviewer.

const { execFileSync } = require('node:child_process');

const LABEL = 'judge-change-approved';

const JUDGE_FILES = [
  /^\.github\/(workflows\/|CODEOWNERS$)/,
  /^\.claude\/(guards\/|hooks\/|settings\.json$)/,
  /^scripts\/(check\.sh|check-test-chain\.js|install-hooks\.js|ci-[^/]*|smoke-known-failures\.json)$/,
  /^evals\/(run-evals|eval-lib)\.js$/,
];
const isJudgeFile = (file) => JUDGE_FILES.some((pattern) => pattern.test(file));
const isTestFile = (file) => /^test\/.+\.test\.js$/.test(file);

const count = (text, pattern) => (text.match(pattern) || []).length;

// Commented-out tests do not run. Only comments that start a line are dropped:
// a `/*` further along is usually part of a string, such as a path glob.
const withoutComments = (source) => source
  .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '')
  .replace(/^[ \t]*\/\/.*$/gm, '');

function measure(source) {
  const code = withoutComments(source);
  return {
    cases: count(code, /(?<![\w.$'"`])(?:t\.)?(?:test|it)\s*\(/g),
    asserts: count(code, /(?<![\w.$'"`])assert(?:\.\w+)*\s*\(/g),
    // Always turns a test off (or every other one, for `only`).
    off: count(code, /(?<![\w.$'"`])(?:(?:t|test|it|describe|suite)\.(?:skip|only|todo)|xit|xtest|xdescribe)\b/g)
      + count(code, /\b(?:skip|only|todo):\s*(?:true|['"`])/g),
    // May turn a test off, for example `skip: !process.env.DATABASE_URL`.
    conditional: count(code, /\bskip:\s*(?!true|false|['"`\d])/g),
  };
}

function checkTestFile({ path, before, after }) {
  const now = measure(after);
  const was = before === null ? null : measure(before);
  const problems = [];
  if (was && was.cases > now.cases) {
    problems.push(`${path}: ${was.cases} test cases became ${now.cases}`);
  } else if (was && was.cases === 0 && was.asserts > now.asserts) {
    // Older test files are plain scripts, so their assertions are the cases.
    problems.push(`${path}: ${was.asserts} assertions became ${now.asserts}`);
  }
  if (now.off > (was ? was.off : 0)) problems.push(`${path}: adds skip, only, todo or xit`);
  // A new file may skip itself without a database; an existing test may not start to.
  if (was && now.conditional > was.conditional) problems.push(`${path}: adds a condition that skips a test`);
  return problems;
}

const testsIn = (command) => new Set(String(command).match(/\btest\/[\w.-]+\.test\.js\b/g) || []);

function checkPackageScripts(before, after) {
  const problems = [];
  const next = JSON.parse(after).scripts || {};
  for (const [name, command] of Object.entries(JSON.parse(before).scripts || {})) {
    const tests = testsIn(command);
    if (!tests.size) continue;
    const kept = testsIn(next[name]);
    const gone = [...tests].filter((file) => !kept.has(file));
    if (gone.length) problems.push(`package.json: "${name}" no longer runs ${gone.join(', ')}`);
    if (count(String(next[name]), /\|\|/g) > count(command, /\|\|/g)) {
      problems.push(`package.json: "${name}" gains a ||, which can hide a failure`);
    }
  }
  return problems;
}

function checkEvalCases(before, after) {
  const kept = new Set(JSON.parse(after).map((item) => item.id));
  const gone = JSON.parse(before).map((item) => item.id).filter((id) => !kept.has(id));
  return gone.length ? [`evals/cases.json: removes ${gone.join(', ')}`] : [];
}

// files: [{ path, oldPath, before, after }]. `before` is null for a new file and
// `after` is null for a deleted one; oldPath differs from path after a rename.
function findProblems(files) {
  const problems = [];
  for (const file of files) {
    const { path, oldPath = path, before, after } = file;
    const judged = [...new Set([oldPath, path])].filter(isJudgeFile);
    if (judged.length) problems.push(`${judged.join(' -> ')}: this file decides what passes`);

    if (after === null) {
      if (path.startsWith('test/')) problems.push(`${path}: test file removed`);
    } else if (isTestFile(oldPath) && !isTestFile(path)) {
      problems.push(`${oldPath}: moved to ${path}, where it does not run as a test`);
    } else if (isTestFile(path)) {
      problems.push(...checkTestFile(file));
    }

    if (oldPath === 'package.json' || oldPath === 'evals/cases.json') {
      const check = oldPath === 'package.json' ? checkPackageScripts : checkEvalCases;
      try {
        if (before !== null) problems.push(...(after === null || path !== oldPath ? [`${oldPath}: removed`] : check(before, after)));
      } catch (error) {
        problems.push(`${oldPath}: could not be read (${error.message})`);
      }
    }
  }
  return problems;
}

// ── Command line ─────────────────────────────────────────────────────────────

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

function changedFiles(baseRef, headRef) {
  const base = git('merge-base', baseRef, headRef).trim();
  // Only the files the rules read: a rebuilt public/app is hundreds of others.
  const parts = git('diff', '--name-status', '-M', '-z', base, headRef, '--',
    'test', 'evals', 'scripts', '.github', '.claude', 'package.json').split('\0');
  const files = [];
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++];
    const oldPath = parts[i++];
    const path = /^[RC]/.test(status) ? parts[i++] : oldPath;
    files.push({
      path,
      oldPath: status.startsWith('C') ? path : oldPath,
      before: /^[AC]/.test(status) ? null : git('show', `${base}:${oldPath}`),
      after: status === 'D' ? null : git('show', `${headRef}:${path}`),
    });
  }
  return files;
}

function main() {
  const { BASE_REF = 'origin/main', HEAD_REF = 'HEAD', JUDGE_CHANGE_APPROVED } = process.env;
  const problems = findProblems(changedFiles(BASE_REF, HEAD_REF));
  if (!problems.length) {
    console.log('ci-judge-guard: no check or test was weakened.');
    return;
  }
  const approved = JUDGE_CHANGE_APPROVED === 'true';
  console.log(`ci-judge-guard: ${approved ? `approved with the ${LABEL} label` : 'BLOCKED'}`);
  for (const problem of problems) console.log(`  - ${problem}`);
  if (approved) return;
  console.log(`If these changes are meant, Mahmoud adds the "${LABEL}" label to the PR. An agent must not add it.`);
  process.exitCode = 1;
}

if (require.main === module) main();

module.exports = { findProblems, measure, LABEL };
