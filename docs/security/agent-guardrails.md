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
| Other | `curl … | sh`, `npm publish`, deleting or re-scoping the repository, changing repository secrets, deleting hosting resources | Ask Mahmoud. |

Merging a reviewed PR with `gh pr merge` is not blocked: that is the normal way to ship.

## Loop mode

The scheduled agent loop ([docs/agent-loop.md](../agent-loop.md)) runs with nobody watching, so it turns on loop mode (`MAAL_AGENT_LOOP=1` or a git-ignored `.claude/loop-mode` file). Loop mode adds hard blocks for the human gates: merging PRs, deploy workflows, `doctl` writes, hosting and DNS CLIs and APIs, the Stripe CLI and API, pushes to anything but a `hel-<number>-<slug>` branch, and deleting remote branches. A second hook entry routes connector (MCP) tools through the guard, and in loop mode it blocks merge tools and Stripe, hosting and DNS writes. Outside loop mode nothing changes.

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
