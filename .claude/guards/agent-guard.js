#!/usr/bin/env node
'use strict';
// Maal agent guardrail (HEL-264): a Claude Code PreToolUse hook.
//
// Wired up in .claude/settings.json, so every checkout and worktree of this
// repo gets it. It refuses a short list of actions that are hard to undo or
// that expose secrets, and says why, so the agent can take the safe route
// (open a PR, use sandbox credentials, ask Mahmoud).
//
// It is a guard against mistakes, not a sandbox: a command hidden inside
// `bash -c "…"` or a script file is not inspected. CI (secret scan, migration
// guard) and branch review remain the real gates.
//
// Input: the hook JSON on stdin ({ tool_name, tool_input, cwd }).
// Exit 2 with a message on stderr blocks the call; exit 0 allows it.
// Anything unexpected allows the call, so a bug here cannot lock a session.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROTECTED_BRANCHES = ['main', 'master'];
const PROTECTED_TABLES = ['users', 'linked_accounts', 'transactions', 'session'];
const SECRET_VARS = [
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'AZURE_OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
  'GROQ_API_KEY', 'GATEWAY_API_KEY', 'AI_API_KEY', 'ISAACUS_API_KEY', 'EXA_API_KEY',
  'RESEND_API_KEY', 'SESSION_SECRET', 'DATABASE_URL', 'BACKUP_RESTORE_DATABASE_URL',
  'RADAR_CRON_SECRET', 'ADMIN_PASSWORD', 'FINNHUB_API_KEY',
];
const LOCAL_DB_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'postgres', 'db', 'host.docker.internal']);

const block = (reason) => ({ block: true, reason });
const ALLOW = { block: false };

// ── Files ────────────────────────────────────────────────────────────────────

// .env, .env.local, .env.production … but not the checked-in templates.
function isSecretEnvFile(filePath) {
  const base = path.basename(String(filePath || ''));
  if (!/^\.env(\..+)?$/.test(base)) return false;
  return !/\.(example|sample|template)$/.test(base);
}

function checkFile(toolName, filePath) {
  if (!filePath) return ALLOW;
  if (isSecretEnvFile(filePath)) {
    return block(`${toolName} on ${path.basename(filePath)} is blocked: env files hold real keys. Use the variable names in DEPLOY.md or a .env.example file instead.`);
  }
  const normalised = String(filePath).split(path.sep).join('/');
  if (toolName !== 'Read' && /(^|\/)\.git\/hooks\//.test(normalised)) {
    return block('Editing .git/hooks directly is blocked: edit .claude/hooks/ and run `node scripts/install-hooks.js`.');
  }
  return ALLOW;
}

// ── Shell commands ───────────────────────────────────────────────────────────

// Drop heredoc bodies and quoted text, so a commit message that mentions
// "git push origin main" does not trip the git rules.
const stripHeredocs = (command) => command.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2\b/g, ' ');

function stripQuoted(command) {
  return stripHeredocs(command)
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

// Quote marks removed but the quoted text kept, so `cat ".env"` is still seen.
// Used where missing a match is worse than an occasional false positive.
const unquote = (command) => stripHeredocs(command).replace(/'([^']*)'/g, '$1').replace(/"((?:[^"\\]|\\.)*)"/g, '$1');

// An argument that names an env file, or a glob that can expand to one.
function namesSecretEnvFile(arg) {
  const value = String(arg || '').replace(/^[<>]+/, '');
  if (isSecretEnvFile(value)) return true;
  return globHitsEnvFile(path.basename(value));
}

// True when a glob aimed at dotfiles (`.e*`, `.[e]nv`, `{.env,x}`) can expand
// to an env file. A bare `*` is left alone: it is not aimed at dotfiles.
const ENV_SAMPLES = ['.env', '.env.local', '.env.production', '.env.development.local'];
function globHitsEnvFile(base) {
  if (!/[*?\[{]/.test(base) || !/^[.\[{]/.test(base)) return false;
  let source = '';
  for (let i = 0; i < base.length; i += 1) {
    const c = base[i];
    if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else if (c === '[') { const end = base.indexOf(']', i + 1); if (end < 0) { source += '\\['; } else { source += base.slice(i, end + 1); i = end; } }
    else if (c === '{') source += '(?:';
    else if (c === '}') source += ')';
    else if (c === ',') source += '|';
    else source += c.replace(/[.+^$()|\\]/g, '\\$&');
  }
  try {
    const pattern = new RegExp(`^(?:${source})$`);
    return ENV_SAMPLES.some((name) => pattern.test(name));
  } catch { return true; } // unreadable glob aimed at dotfiles: refuse
}

// A single `&` (background) also starts a new command, as do `&&`, `||`, `;`, `|` and a newline.
// The `&` inside a redirection (`2>&1`, `>&2`, `&>file`) is not a separator, so
// redirections are taken out first; otherwise `git push 2>&1 --force` would be cut in two.
// A backslash-escaped character is never an operator, so it is neutralised first
// (`\>&` is a literal `>` followed by a real `&`); the backslash itself is kept.
const segments = (command) => command
  .replace(/\\[\s\S]/g, '\\_')
  .replace(/\d*[<>]&\d*-?/g, ' ')
  .replace(/&>>?/g, ' > ')
  .split(/&&|\|\||[;\n|&]/).map((s) => s.trim()).filter(Boolean);

// For text whose quote marks were removed (unquote): a backslash there may have
// come from inside single quotes, where it escapes nothing, so `segments` could
// join two commands. These callers only ask "does any command start with X",
// so they also get every piece of a plain cut at each separator character.
const looseSegments = (command) => [...new Set([
  ...segments(command),
  ...command.split(/[;\n|&]+/).map((s) => s.trim()).filter(Boolean),
])];

// The words of a git subcommand, or null if the segment is not that subcommand.
function gitArgs(segment, subcommand) {
  const m = segment.match(/^(?:\w+=\S*\s+)*git\s+((?:-[cC]\s+\S+\s+|--\S+\s+)*)(\S+)\s*(.*)$/);
  if (!m || m[2] !== subcommand) return null;
  return m[3].split(/\s+/).filter(Boolean);
}

function currentBranch(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: cwd || process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 }).trim();
  } catch { return ''; }
}

function checkGit(segment, ctx) {
  const push = gitArgs(segment, 'push');
  if (push) {
    if (push.some((a) => a === '-f' || a === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(a))) {
      return block('`git push --force` is blocked. Use `--force-with-lease` on your own branch, never on main.');
    }
    if (push.some((a) => a === '--mirror' || a === '--all')) return block('`git push --mirror/--all` is blocked: push one branch by name.');
    if (push.includes('--no-verify')) return block('`git push --no-verify` is blocked: it skips the repo hooks.');
    const refs = push.filter((a) => !a.startsWith('-'));
    const targetsProtected = refs.slice(1).some((ref) => {
      let target = ref.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, '');
      // `git push origin HEAD` (or `@`) pushes whatever branch is checked out.
      if (target === 'HEAD' || target === '@') target = ctx.branch();
      return PROTECTED_BRANCHES.includes(target);
    });
    if (targetsProtected) return block('Pushing straight to main is blocked. Push your `hel-<number>-<slug>` branch and open a PR.');
    if (refs.length <= 1 && PROTECTED_BRANCHES.includes(ctx.branch())) {
      return block('You are on main: pushing it directly is blocked. Create a `hel-<number>-<slug>` branch and open a PR.');
    }
  }
  const commit = gitArgs(segment, 'commit');
  if (commit && (commit.includes('--no-verify') || commit.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)))) {
    return block('`git commit --no-verify` is blocked: it skips the secret-scan pre-commit hook.');
  }
  const branch = gitArgs(segment, 'branch');
  if (branch && branch.some((a) => /^-[a-zA-Z]*[dD]/.test(a) || a === '--delete') && branch.some((a) => PROTECTED_BRANCHES.includes(a))) {
    return block('Deleting main is blocked.');
  }
  // `git restore --staged <path>` only takes a file out of the index; every
  // other form can overwrite working files. Fail closed: the only options let
  // through are exactly `--staged`, `-S` and `--`. Anything else is blocked,
  // including an abbreviated long option (`--work`), a second option, and a
  // quoted or expanded word, which could hide a flag from this check.
  const restore = gitArgs(segment, 'restore');
  if (restore) {
    const separator = restore.indexOf('--');
    const options = (separator === -1 ? restore : restore.slice(0, separator)).filter((a) => a.startsWith('-'));
    const unstageOnly = options.length > 0
      && options.every((a) => a === '--staged' || a === '-S')
      // Plain words only: a quote, `$`, glob or `~` could turn into a flag once the shell expands it.
      && restore.every((a) => /^[\w./@+-]+$/.test(a));
    if (!unstageOnly) {
      return block('`git restore` is blocked unless it only unstages: it can discard uncommitted work for good. Allowed form: `git restore --staged <unquoted paths>`, with no other option. Otherwise ask Mahmoud.');
    }
  }
  const config = gitArgs(segment, 'config');
  if (config && config.some((a) => /^core\.hookspath$/i.test(a))) {
    return block('Changing core.hooksPath is blocked: it would turn off the secret-scan pre-commit hook.');
  }
  return ALLOW;
}

function checkRm(segment) {
  const m = segment.match(/^(?:sudo\s+)?rm\s+(.*)$/);
  if (!m) return ALLOW;
  const args = m[1].split(/\s+/).filter(Boolean);
  const recursive = args.some((a) => /^-[a-zA-Z]*[rR]/.test(a) || a === '--recursive');
  if (!recursive) return ALLOW;
  const targets = args.filter((a) => !a.startsWith('-'));
  const dangerous = targets.find((t) => {
    const clean = t.replace(/\/+$/, '') || '/';
    return ['/', '/*', '~', '$HOME', '${HOME}', '.', '..', '*', '.git'].includes(clean)
      || /^(~|\$HOME|\$\{HOME\})\/\*?$/.test(t)
      || /(^|\/)\.git$/.test(clean)
      || /^\/[^/]+(\/[^/]+)?$/.test(clean); // /Users, /Users/name, /etc …
  });
  return dangerous ? block(`\`rm -r\` on ${dangerous} is blocked: the target is too broad. Remove a specific folder inside the project.`) : ALLOW;
}

function checkSecrets(raw, stripped) {
  if (/\b(sk|rk)_live_[A-Za-z0-9]/.test(raw)) {
    return block('A live Stripe key is in this command. Development and tests use Stripe test keys only.');
  }
  for (const segment of looseSegments(unquote(raw))) {
    const m = segment.match(/^(?:sudo\s+)?(cat|less|more|head|tail|bat|nl|strings|xxd|base64|source|\.|open|code|cp|scp|grep|rg|awk|sed)([\s<>].*)$/);
    if (m && m[2].split(/[\s<>]+/).some(namesSecretEnvFile)) {
      return block('Reading an env file from the shell is blocked: it would print real keys into the transcript.');
    }
  }
  for (const segment of segments(stripped)) {
    if (/^(printenv|env|export\s+-p|set)\s*$/.test(segment)) {
      return block('Dumping the whole environment is blocked: it prints real keys. Check one non-secret variable by name, or use GET /health for integration flags.');
    }
  }
  const vars = SECRET_VARS.join('|');
  if (new RegExp(`\\b(echo|printf|printenv)\\b[^|;&\\n]*\\$?\\{?(${vars})\\b`).test(raw)) {
    return block('Printing a secret environment variable is blocked. Test for its presence instead, for example `[ -n "$NAME" ] && echo set`.');
  }
  return ALLOW;
}

const isLocalDbHost = (host) => {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  // A plain $VAR is allowed (its value is not visible here); $(…) and backticks are not.
  return h === '' || h.startsWith('/') || /^\$\{?\w+\}?$/.test(h) || LOCAL_DB_HOSTS.has(h) || LOCAL_DB_HOSTS.has(`[${h}]`);
};
const hostedDb = (host) => block(`A database on ${host} is named in this command. Agents work against a local or disposable database only, never a hosted one.`);

function checkDatabase(raw) {
  // Connection URLs, with or without a user and password part.
  for (const m of raw.matchAll(/\bpostgres(?:ql)?:\/\/([^\s'"`]*)/gi)) {
    const authority = m[1].split(/[/?#]/)[0];
    const hostPort = authority.slice(authority.lastIndexOf('@') + 1);
    const host = hostPort.startsWith('[') ? hostPort.slice(0, hostPort.indexOf(']') + 1) : hostPort.split(':')[0];
    if (!isLocalDbHost(host)) return hostedDb(host);
  }
  // PGHOST=…, host=… in a connection string, and -h/--host on the Postgres tools.
  const plain = unquote(raw);
  for (const m of plain.matchAll(/\b(?:PGHOST|host(?:addr)?)=([^\s;&|]+)/g)) {
    if (!isLocalDbHost(m[1])) return hostedDb(m[1]);
  }
  for (const segment of looseSegments(plain)) {
    if (!/^(?:\w+=\S*\s+)*(psql|pg_dump|pg_dumpall|pg_restore|createdb|dropdb|pgbench)\b/.test(segment)) continue;
    for (const m of segment.matchAll(/\s(?:-h\s*|--host[=\s]\s*)([^\s-][^\s]*)/g)) {
      if (!isLocalDbHost(m[1])) return hostedDb(m[1]);
    }
  }
  const tables = PROTECTED_TABLES.join('|');
  if (new RegExp(`\\b(DROP\\s+TABLE|TRUNCATE(\\s+TABLE)?|ALTER\\s+TABLE|DELETE\\s+FROM)\\s+(IF\\s+EXISTS\\s+)?(ONLY\\s+)?"?(public\\.)?(${tables})"?\\b`, 'i').test(raw)
    && /\b(psql|pg_restore|node\s+-e|node\s+--eval)\b/.test(raw)) {
    return block('Changing a protected table (users, linked_accounts, transactions, session) from the shell is blocked. See the engineering rules in CLAUDE.md.');
  }
  return ALLOW;
}

function checkMisc(stripped) {
  if (/\b(curl|wget)\b[^|;&\n]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/.test(stripped)) {
    return block('Piping a download into a shell is blocked. Download the script, read it, then run it.');
  }
  for (const segment of segments(stripped)) {
    if (/^(?:\w+=\S*\s+)*npm\s+publish\b/.test(segment)) return block('`npm publish` is blocked: this app is not a published package.');
    if (/^gh\s+repo\s+(delete|archive)\b/.test(segment) || /^gh\s+repo\s+edit\b.*--visibility\b/.test(segment)) {
      return block('Deleting, archiving or changing the visibility of the repository is blocked.');
    }
    if (/^gh\s+secret\s+(set|delete|remove)\b/.test(segment)) return block('Changing repository secrets is blocked: Mahmoud manages them.');
    if (/^doctl\b.*\b(delete|destroy)\b/.test(segment)) return block('Deleting hosting resources is blocked.');
  }
  return ALLOW;
}

// ── The judge-change label (HEL-304) ─────────────────────────────────────────
// scripts/ci-judge-guard.js fails a PR that weakens its own checks unless this
// label is on it. Agents work from Mahmoud's GitHub account, so CI cannot tell
// who added the label: the rule that only he adds it has to be enforced here.

const JUDGE_LABEL = 'judge-change-approved';
const JUDGE_LABEL_REASON = `Adding the \`${JUDGE_LABEL}\` label is Mahmoud's decision: it lets a PR change the checks that judge it. Say in the PR what changed and why, and ask him to add it.`;

function checkJudgeLabel(raw) {
  if (!raw.includes(JUDGE_LABEL)) return ALLOW;
  // Text that only quotes such a command (a commit message, a PR comment, a search) is not one.
  if (!/(?:^|[\s(`/])(gh|curl)\s/.test(stripQuoted(raw))) return ALLOW;
  const withoutText = raw.replace(/(\s(?:--body|--title|--message|-[btm])[\s=]+)(?:'[^']*'|"(?:[^"\\]|\\.)*")/g, '$1_');
  // The value may be a list with spaces, or a variable set earlier in the command.
  const names = (call, flag) => [...call.matchAll(new RegExp(`(?:${flag})[\\s=]+(.*?)(?=\\s--?\\w|$)`, 'g'))]
    .some((m) => m[1].includes(JUDGE_LABEL) || m[1].includes('$'));
  const adds = looseSegments(unquote(withoutText)).some((segment) => {
    // Not anchored, so `for … do gh …`, `$(gh …)` and `timeout 20 gh …` are seen.
    const call = segment.match(/(?:^|[\s(`/])(gh|curl)\s.*$/);
    if (!call || /\s(-X|--method|--request)[\s=]*(DELETE|GET)\b/i.test(call[0])) return false;
    if (names(call[0], '--add-label') || names(call[0], '\\blabels\\[\\]')) return true;
    if (/\bgh\s+(pr|issue)\s+(create|new)\b/.test(call[0])) return names(call[0], '--label|\\s-l');
    // A JSON body: to the labels endpoint, or to the issue itself with a labels list.
    const sendsBody = /\s(--input|-d|--data(-\w+)?|--json)\b/.test(call[0]);
    return sendsBody && (/\/labels\b/.test(call[0]) || (/\/issues\/\S+/.test(call[0]) && /"labels"/.test(raw)));
  });
  return adds ? block(JUDGE_LABEL_REASON) : ALLOW;
}

// Connector tools: only label fields count, at any depth, so a comment may name the label.
function checkJudgeLabelTool(toolInput) {
  const adds = (value, inLabels) => {
    if (typeof value === 'string') return inLabels && value.includes(JUDGE_LABEL);
    if (!value || typeof value !== 'object' || value.type === 'remove') return false;
    return Object.entries(value).some(([key, item]) => !/remove/i.test(key) && adds(item, inLabels || /label/i.test(key)));
  };
  return adds(toolInput, false) ? block(JUDGE_LABEL_REASON) : ALLOW;
}

// ── Loop mode (HEL-302) ──────────────────────────────────────────────────────
// The scheduled agent loop (docs/agent-loop.md) runs with no human watching.
// It turns loop mode on with MAAL_AGENT_LOOP=1 or by creating .claude/loop-mode
// (git-ignored). In loop mode the human gates are hard blocks: merging,
// deploying, hosting and DNS changes, Stripe writes, and pushes to any branch
// that is not an issue branch. Interactive sessions are unaffected.

const LOOP_MARKER = path.join(__dirname, '..', 'loop-mode');
const LOOP_GATE = 'is a human gate. The agent loop leaves it for Mahmoud: mark the PR ready, move the Linear issue to In Review and say what he needs to check.';
const GATED_HOSTS = /\b(api\.render\.com|api\.digitalocean\.com|api\.cloudflare\.com|api\.stripe\.com|dashboard\.render\.com)\b/i;
const ISSUE_BRANCH = /^hel-\d+(-[a-z0-9.-]+)?$/;

function loopModeOn() {
  if (process.env.MAAL_AGENT_LOOP === '1') return true;
  try { return fs.existsSync(LOOP_MARKER); } catch { return false; }
}

function checkLoopCommand(raw, ctx) {
  const plain = unquote(raw);
  if (GATED_HOSTS.test(plain)) return block(`Calling a hosting, DNS or Stripe API ${LOOP_GATE}`);
  for (const segment of looseSegments(stripHeredocs(plain))) {
    if (/^gh\s+pr\s+merge\b/.test(segment)) return block(`Merging a PR ${LOOP_GATE}`);
    if (/^gh\s+api\b.*\/pulls\/\d+\/(merge|ccr\/auto_merge)\b/.test(segment)) return block(`Merging a PR ${LOOP_GATE}`);
    if (/^gh\s+api\b.*\/merges\b/.test(segment)) return block(`Merging into a branch ${LOOP_GATE}`);
    if (/^gh\s+(workflow\s+run|release\s+create|run\s+rerun)\b/.test(segment) && /deploy|release|prod/i.test(segment)) {
      return block(`Starting a deploy ${LOOP_GATE}`);
    }
    if (/^doctl\b/.test(segment) && !/\b(list|get|logs|spec\s+validate|--help|version)\b/.test(segment)) {
      return block(`Changing DigitalOcean (apps, domains, DNS) ${LOOP_GATE}`);
    }
    if (/^(render|wrangler|flarectl|vercel)\b/.test(segment)) return block(`Using a hosting or DNS CLI ${LOOP_GATE}`);
    if (/^stripe\b/.test(segment)) return block(`Using the Stripe CLI ${LOOP_GATE}`);
  }
  for (const segment of segments(stripQuoted(raw))) {
    const push = gitArgs(segment, 'push');
    if (!push) continue;
    if (push.includes('--delete') || push.includes('-d') || push.some((a) => a.startsWith(':'))) {
      return block(`Deleting a remote branch ${LOOP_GATE}`);
    }
    const refs = push.filter((a) => !a.startsWith('-')).slice(1);
    const targets = refs.length ? refs.map((ref) => ref.replace(/^\+/, '').split(':').pop().replace(/^refs\/heads\//, ''))
      : [ctx.branch()];
    const resolved = targets.map((t) => (t === 'HEAD' || t === '@' ? ctx.branch() : t));
    const stray = resolved.find((t) => !ISSUE_BRANCH.test(t));
    if (stray !== undefined) return block(`The agent loop pushes only \`hel-<number>-<slug>\` issue branches, not \`${stray || 'this branch'}\`.`);
  }
  return ALLOW;
}

// MCP tools (connectors) in loop mode: no merges, no Stripe writes, no hosting or DNS writes.
function checkLoopTool(toolName) {
  const name = String(toolName || '');
  if (!name.startsWith('mcp__')) return ALLOW;
  const readOnly = /(read|search|list|get|fetch|documentation|details|analytics|describe|whoami)/i.test(name.split('__').pop());
  if (/merge/i.test(name)) return block(`Merging (${name}) ${LOOP_GATE}`);
  if (/stripe/i.test(name) && !readOnly) return block(`A Stripe write (${name}) ${LOOP_GATE}`);
  if (/(cloudflare|digitalocean|render|vercel|dns)/i.test(name) && !readOnly) return block(`A hosting or DNS change (${name}) ${LOOP_GATE}`);
  return ALLOW;
}

function checkCommand(command, ctx) {
  const raw = String(command || '');
  if (!raw.trim()) return ALLOW;
  const stripped = stripQuoted(raw);
  // Heredoc bodies are file content (docs, tests), not something being run.
  for (const result of [checkSecrets(raw, stripped), checkDatabase(stripHeredocs(raw)), checkMisc(stripped), checkJudgeLabel(raw)]) {
    if (result.block) return result;
  }
  for (const segment of segments(stripped)) {
    for (const result of [checkGit(segment, ctx), checkRm(segment)]) if (result.block) return result;
  }
  if (ctx.loop()) return checkLoopCommand(raw, ctx);
  return ALLOW;
}

// ── Entry points ─────────────────────────────────────────────────────────────

function evaluate(toolName, toolInput = {}, options = {}) {
  let branchName = options.branch;
  const ctx = {
    branch: () => (branchName === undefined ? (branchName = currentBranch(options.cwd)) : branchName),
    loop: () => (options.loop === undefined ? loopModeOn() : options.loop),
  };
  if (toolName === 'Bash') return checkCommand(toolInput.command, ctx);
  if (String(toolName || '').startsWith('mcp__')) {
    const label = checkJudgeLabelTool(toolInput);
    if (label.block) return label;
    return ctx.loop() ? checkLoopTool(toolName) : ALLOW;
  }
  if (['Read', 'Edit', 'Write', 'NotebookEdit'].includes(toolName)) {
    return checkFile(toolName, toolInput.file_path || toolInput.notebook_path);
  }
  if (toolName === 'Grep') {
    // Searching inside an env file, or with a glob aimed at one, prints its lines.
    const glob = String(toolInput.glob || '');
    if ([toolInput.path, glob, ...glob.split(/[,\s{}]+/)].some(namesSecretEnvFile)) {
      return block('Searching env files is blocked: matches would print real keys. Use the variable names in DEPLOY.md instead.');
    }
  }
  return ALLOW;
}

function main() {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { input += chunk; });
  process.stdin.on('end', () => {
    try {
      const event = JSON.parse(input || '{}');
      const result = evaluate(event.tool_name, event.tool_input || {}, { cwd: event.cwd });
      if (result.block) {
        process.stderr.write(`BLOCKED by the Maal agent guard: ${result.reason}\n`);
        process.exit(2);
      }
    } catch (error) {
      process.stderr.write(`agent-guard: could not read the hook input (${error.message}); allowing.\n`);
    }
    process.exit(0);
  });
}

if (require.main === module) main();

module.exports = { evaluate, isSecretEnvFile, stripQuoted, LOOP_MARKER };
