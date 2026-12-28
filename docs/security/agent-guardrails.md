# Agent guardrails

Coding agents work on this repo in many worktrees at once. `.claude/settings.json`
runs `.claude/guards/agent-guard.js` before every agent shell command, file
read or edit, and content search (a Claude Code `PreToolUse` hook). The file is checked in, so every
checkout and worktree gets it with no set-up.

When the guard blocks a call, the agent sees the reason and the safe route.

## What it blocks

| Area | Blocked | Do this instead |
|---|---|---|
| Git | Push to `main` (by name, or a bare `git push` while on `main`), `--force`, `--all`, `--mirror` | Push your `hel-<number>-<slug>` branch and open a PR. `--force-with-lease` on your own branch is allowed. |
| Git | `commit --no-verify`, `push --no-verify`, changing `core.hooksPath`, editing `.git/hooks/` | Fix what the secret-scan hook reports. Edit `.claude/hooks/` to change a hook. |
| Git | Deleting `main` | — |
| Files | `rm -r` on `/`, `~`, `.`, `*`, `.git` or a top-level system folder | Remove a named folder inside the project. |
| Secrets | Reading or editing `.env` files (not `.env.example`); `printenv`, bare `env`; printing a known secret variable; a live Stripe key in a command | Check a variable is set without printing it, or read `/health`. Use test keys. |
| Database | A `postgres://` URL, `-h`/`--host`, `host=` or `PGHOST` that names a host that is not local; `DROP`, `TRUNCATE`, `ALTER` or `DELETE FROM` on `users`, `linked_accounts`, `transactions` or `session` through `psql` or `node -e` | Use a local or disposable database. Put new data in additive side tables. |
| Labels | Adding `judge-change-approved` to a PR, with `gh`, `curl` or a connector | Say in the PR which check changed and why. Mahmoud adds the label. |
| Other | `curl … | sh`, `npm publish`, deleting or re-scoping the repository, changing repository secrets, deleting hosting resources | Ask Mahmoud. |

## Deny rules

`.claude/settings.json` also carries permission deny rules. Claude Code checks
them before anything else, in every permission mode, so they hold when nobody
is there to answer a prompt.

| Denied | Why |
|---|---|
| Reading `.env`, `.env.local`, `.env.production`, `.env.*.local` | Real keys would land in the transcript. |
| `git reset --hard` (any `git … --hard`), `git clean`, `git checkout -- <path>`, `git checkout .`, `git stash drop`, `git stash clear` | They discard uncommitted work, and Claude Code's rewind cannot bring back files a shell command changed. |
| `gh pr merge`, `gh api` calls with `merge` or `Merge` in them (the second catches the GraphQL `enablePullRequestAutoMerge` mutation) | Every merge to `main` deploys to production. Mahmoud merges. |

A deny rule matches the text of the command only. It does not see inside
`bash -c "…"` or a script, and the `gh api *merge*` rule also refuses harmless
reads that mention a `mergeable` field; read those with `gh pr view` instead.
If Mahmoud wants agents to merge on his word again, move the two merge rules
from `deny` to `ask`.

`git restore` is not a deny rule, because a deny rule cannot carry an exception
and `git restore --staged <path>` only unstages. The guard
(`.claude/guards/agent-guard.js`) fails closed: it lets through only
`git restore --staged <paths>` (or `-S`) with unquoted paths and no other
option, and blocks every other form, including abbreviated options such as
`--work` and quoted or `$`-expanded words that could hide a flag. Like the deny
rules, it reads the command text, so it does not see `git` run by full path,
through `command`/`env`, or inside `bash -c`. Tests: `test/agent-guard.test.js`.

## Stop hook

`.claude/guards/on-stop.sh` runs when an agent tries to end a turn. If code
changed against `origin/main` and `bash scripts/check.sh` has not passed on
exactly this state of the checkout, it runs the checks. A failure sends the
agent back with the last lines of the output. After three failed tries in a
row it lets the turn end with a visible "not verified" message, so a check
that cannot pass in that session does not trap it. Markdown-only and `docs/`
changes are skipped. Its state lives in the checkout's own git directory
(`maal-check.*`), so worktrees do not share it. Tests: `test/on-stop-hook.test.js`.

## Judge guard

The agent that writes the code must not be able to weaken the check that judges
it. `.github/workflows/judge-guard.yml` runs `scripts/ci-judge-guard.js` on every
PR except Dependabot's own. The "Checks not weakened" job fails when a PR:

- deletes a test file or an eval case, or leaves a test file with fewer test cases or no assertions;
- stops an npm script running a test file or failing when it fails;
- adds `.skip`, `.only`, `.todo`, `xit`, or a condition or early
  `process.exit(0)` that skips tests in an existing file;
- changes a workflow, `CODEOWNERS`, the agent guard and its settings, the hooks,
  `scripts/check.sh`, `scripts/check-test-chain.js`, a `scripts/ci-*` file, the
  smoke test's known failures, the eval runner, or the client's type-check settings.

That includes adding a database suite to `scripts/ci-postgres-contract.sh`.

It passes once Mahmoud adds the `judge-change-approved` label. The job uses the
workflow and script on `main` (`pull_request_target`), so a PR cannot switch it
off by editing them, and it only reads the PR's files and never runs them.

What it does not do: it counts test cases and does not judge them. A loosened
assertion, a test swapped for a weaker one, or a test wrapped in an `if` still
needs the reviewer; the job log lists test names that are gone. Changes to
`scripts/render-test.js` and `scripts/smoke-routes.mjs` pass, because new pages
add to them often. The label stays on when more commits are
pushed; take it off to be asked again. All agents use Mahmoud's GitHub account,
so only the agent guard stops one from adding the label. The job blocks a merge
only once "Checks not weakened" is a required check in the "Protect main" ruleset.
Tests: `test/ci-judge-guard.test.js`.

## Branch rules

CI and review are the real gates, and a gate only holds if `main` is protected.
A ruleset named "Protect main" (Settings → Rules → Rulesets) is active with no
bypass, so it binds admins too. It requires a pull request, requires the two
CI jobs by name ("Tests, PostgreSQL migrations and route smoke" and "Secret
scan and migration guard"), blocks force pushes and blocks deleting `main`.
It does not require a branch to be up to date with `main`, because with
several PRs open that forces a re-merge on each one every time another lands.
Both jobs start on every PR so that a required check is never left pending;
on a docs-only PR the tests job passes after `scripts/ci-code-changed.sh`
tells it to skip the work. GitHub enforces rulesets on a free plan only while
the repository is public. `.github/CODEOWNERS` lists the
files that decide what passes; requiring code-owner review only works once
agent PRs are opened by an account other than Mahmoud's, because an author
cannot approve their own PR.

## Loop mode

The scheduled agent loop ([docs/agent-loop.md](../agent-loop.md)) runs with nobody watching, so it turns on loop mode (`MAAL_AGENT_LOOP=1` or a git-ignored `.claude/loop-mode` file). Loop mode adds hard blocks for the human gates: merging PRs, deploy workflows, `doctl` writes, hosting and DNS CLIs and APIs, the Stripe CLI and API, pushes to anything but a `hel-<number>-<slug>` branch, and deleting remote branches. A second hook entry routes connector (MCP) tools through the guard, and in loop mode it blocks merge tools and Stripe, hosting and DNS writes. Outside loop mode nothing changes.

## Cloud threads

A cloud thread in a Claude project loads this repository's `CLAUDE.md` and skills but not the
hooks or deny rules in `.claude/settings.json`, so the guard, loop mode and the Stop hook do
nothing there by themselves (found 22 Dec 2026). The `maal-guard` plugin in
[tools/maal-guard-plugin](../../tools/maal-guard-plugin/README.md) carries the guard and loop
mode into those threads through Mahmoud's claude.ai account. It holds a copy, so build and
upload it again after changing `agent-guard.js`. The deny rules and the Stop hook still do not
apply in cloud threads; CI and the "Protect main" ruleset do. The agent loop probes the guard
at the start of each run and stops if it is missing.

## Limits

- It guards against mistakes. It is not a sandbox: a command inside `bash -c "…"`,
  a script file or an `npm` script is not inspected.
- A content search over a whole folder is not blocked. The search tool skips
  git-ignored files such as `.env` by default; the guard blocks searches aimed
  at an env file by path or glob.
- It covers Claude Code only. Other agent tools need their own rule files.
- CI stays the real gate: secret scan, protected-migration guard and tests.
- If the guard script cannot read its input it allows the call, so a fault in
  the guard cannot lock a session.

## Changing it

Edit `.claude/guards/agent-guard.js` and add a case to `test/agent-guard.test.js`
for every rule, both a blocked example and an allowed one. Try a command by hand:

```bash
echo '{"tool_name":"Bash","tool_input":{"command":"git push origin main"}}' | node .claude/guards/agent-guard.js
```

Exit code 2 with a `BLOCKED` line means the call is refused; 0 means allowed.

To override a rule for one task, Mahmoud runs the command himself in a terminal.
