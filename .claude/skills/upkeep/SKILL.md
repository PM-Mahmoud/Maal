---
name: upkeep
description: Run one HelloMaal maintenance job against a numeric target - failing checks on main, dependencies, flaky tests, CI time, bundle size, dead code, fuzzing the money parsers, or stale docs. Use when the agent loop has no issue to build, or when asked to do upkeep, maintenance or a tidy-up.
---

# Upkeep: one job, one number

Pick one job, measure it, and act only if it misses its target. Meeting the target is a good
result: log the number and stop. Don't tidy for its own sake.

## Limits

- One job per run, and one open upkeep PR at a time. If one is open, measure and log only.
- Each job runs at most once in 7 days.
- Job 1 is exempt from both limits: check it every run, and fix it even if another upkeep
  PR is open.
- Work that needs a PR gets a Linear issue first, named `Upkeep: <job>`, set to In Progress.
- Every rule in `CLAUDE.md` applies, and so does every human gate. Mahmoud merges.
- No behaviour, copy, price or figure changes. If the job needs one, write an issue instead.
- Aim for under 300 changed lines, leaving out lockfiles and `public/app/`.

## Pick the job

Job 1 first, always. If `main` is healthy, take the job whose last run is oldest. The last
runs are the **Agent loop runs** rows named `Upkeep: <job>`; a job with no row is oldest.

| # | Job | Measure | Target |
|---|---|---|---|
| 1 | `main-health` | Newest finished run on `main` of `ci.yml`, `guards.yml` and `evals.yml`, asked per workflow as in the `agent-loop` skill | All green |
| 2 | `dependencies` | Open Dependabot PRs and their age | None older than 14 days |
| 3 | `flaky-tests` | Tests that failed, then passed on the same commit, in 7 days of CI | 0 |
| 4 | `ci-time` | Median length of the last 20 successful CI runs | 180 seconds or less |
| 5 | `bundle-size` | Gzipped size of the scripts `public/app/index.html` loads | 140 KB or less |
| 6 | `dead-code` | Files and exports nothing imports, in one folder per run | None left in that folder |
| 7 | `fuzz` | One parser that reads money, dates or a statement, given 10,000 generated inputs | No crash, hang or wrong amount |
| 8 | `docs` | `PROGRESS.md` lines whose work is finished; links in `docs/` to missing files | 0 |

Starting points on 25 Dec 2026: CI median 173 seconds, first-load scripts 135 KB, nine
Dependabot PRs up to 12 days old, advisor evals failing on `main`. If a target is met for a
month, propose a tighter one in the PR. Never loosen a target to pass it.

## How to do each one

1. **main-health.** Read the failing log before anything else. Decide which is wrong, the
   code or the check, and say how you know. If an open PR or issue already covers it, work
   from that issue and don't open a second. Fix it with a test that failed first. Never delete,
   skip or loosen a check to make it green; if the check itself is wrong, the PR says so at
   the top, because Mahmoud has to agree.
2. **dependencies.** Oldest first. Read the changelog for breaking changes, run the tests on
   the Dependabot branch, and comment on the PR: safe to merge, or what breaks. Majors get
   one PR each. You don't merge.
3. **flaky-tests.** Find the cause (time, order, shared state, network) and fix that. A retry
   or a longer timeout is not a fix.
4. **ci-time.** Find the slowest step first. Never drop a check to save time.
5. **bundle-size.** Find what grew, then load it on demand. Prove the screen still works with
   the `verify` skill. The one-open-bundle-PR rule applies.
6. **dead-code.** Prove each removal: search `client/`, `routes/`, `services/`, `lib/`, `db/`,
   `shared/`, `scripts/`, `views/`, `test/` and `package.json`, dynamic imports and generated
   `.cjs` twins included. Leave migrations, and anything `docs/architecture.md` says is kept.
7. **fuzz.** Use a fixed seed so a failure repeats. Every fault becomes a small named test.
   Start with `shared/typed-money.mjs`, then statement import. Keep the fuzz run itself out
   of `npm test`.
8. **docs.** Check each line against GitHub and Linear before removing it. `PLAN.md` belongs to
   the lead: report a stale row in the log's **Needs Mahmoud** field, don't edit it.

## Finish

The PR body gives the number before, the number after and the command that measures it. Log
one row named `Upkeep: <job>, <before> to <after>`, or `Upkeep: <job>, on target at <n>`.
