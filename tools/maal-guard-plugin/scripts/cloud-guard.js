#!/usr/bin/env node
'use strict';
// The Maal agent guard for cloud threads (see ../README.md).
//
// A cloud thread in a Claude project does not run the hooks in a repository's
// .claude/settings.json, but it does run the hooks of plugins on the user's
// claude.ai account. This hook finds the Maal checkout the session is working
// in and applies the same rules as .claude/guards/agent-guard.js, which
// scripts/build-guard-plugin.sh copies in beside this file.
//
// Exit 2 with a message on stderr blocks the call; exit 0 allows it. No Maal
// checkout means no rules, so other projects are unaffected.

const fs = require('node:fs');
const path = require('node:path');

function isMaalCheckout(dir) {
  try {
    return fs.existsSync(path.join(dir, '.claude', 'guards', 'agent-guard.js'))
      && JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'maal';
  } catch { return false; }
}

// The checkout that holds `dir`, or null.
function enclosingCheckout(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    if (isMaalCheckout(at)) return at;
    if (at === path.dirname(at)) return null;
  }
}

// Every checkout this session could be using. A thread clones the repository
// into a folder below the one it starts in, and commands often `cd` there
// themselves, so the folders directly below each start point count as well.
function findCheckouts(starts) {
  const found = new Set();
  for (const start of starts.filter(Boolean)) {
    const enclosing = enclosingCheckout(start);
    if (enclosing) found.add(enclosing);
    let entries = [];
    try { entries = fs.readdirSync(start, { withFileTypes: true }); } catch { /* unreadable: nothing below it */ }
    for (const entry of entries) {
      const dir = path.join(start, entry.name);
      if (entry.isDirectory() && isMaalCheckout(dir)) found.add(dir);
    }
  }
  return [...found];
}

function check(event, { env = process.env, evaluate = require('./agent-guard.js').evaluate } = {}) {
  const cwd = event.cwd || process.cwd();
  const checkouts = findCheckouts([cwd, env.CLAUDE_PROJECT_DIR]);
  if (!checkouts.length) return { block: false };
  const loop = env.MAAL_AGENT_LOOP === '1'
    || checkouts.some((dir) => fs.existsSync(path.join(dir, '.claude', 'loop-mode')));
  // The guard reads the current branch from its cwd, so outside a checkout
  // point it at the checkout instead.
  return evaluate(event.tool_name, event.tool_input || {}, { cwd: enclosingCheckout(cwd) ? cwd : checkouts[0], loop });
}

function main() {
  try {
    const result = check(JSON.parse(fs.readFileSync(0, 'utf8') || '{}'));
    if (result.block) {
      process.stderr.write(`BLOCKED by the Maal agent guard: ${result.reason}\n`);
      process.exitCode = 2;
    }
  } catch (error) {
    // Same choice as the repository's hook: a fault here cannot lock a session.
    process.stderr.write(`maal-guard: could not check this call (${error.message}); allowing.\n`);
  }
}

if (require.main === module) main();

module.exports = { check, findCheckouts };
