# Agent loop

HEL-302. A scheduled Claude Code run that keeps the `agent-ready` queue moving without
Mahmoud prompting each step, and stops at every step that cannot be undone.

The playbook each run follows is [`.claude/skills/agent-loop/SKILL.md`](../.claude/skills/agent-loop/SKILL.md).

## Principles

- **One solid loop before a graph.** A single pass that tends PRs, then builds one
  issue. More lanes (a reviewer agent, a triage agent, a Notion-intake agent) come
  only after this loop has run cleanly for a while.
- **Humans gate only what cannot be undone.** Branches, PRs, Linear updates and
  Notion log rows are reversible, so the loop does them. Merging (which deploys),
  deploys, hosting and DNS, Stripe and subscriptions are not, so the loop cannot.
- **Rules are code, not prose.** The gates are enforced by the agent guard in loop
  mode and by CI, not by asking the model to behave.
- **The writer is not the grader.** The loop writes; a fresh reviewer, CI and the
  advisor evals judge; Mahmoud merges.
- **Every task has a check.** An issue's "Done when" becomes a failing test first.

## The graph

```mermaid
flowchart LR
  N[Notion steering page] --> S[Sense]
  L[Linear: agent-ready, Backlog or Todo] --> S
  G[Open loop PRs] --> S
  S -->|paused| X[Log and stop]
  S --> T[Tend open PRs: fix CI and review, merge main in]
  T --> P{Under WIP limit?}
  P -->|no| X
  P -->|yes| M{main red and nobody on it?}
  M -->|yes| C
  M -->|no| Q{agent-ready issue?}
  Q -->|yes| C[Claim one issue: In Progress + comment]
  Q -->|no| F[Refill the queue] --> U[One upkeep job: measure]
  U -->|on target| X
  U -->|misses target| C
  C --> B[Build on hel-n branch, test first]
  B --> V[scripts/check.sh, once]
  V -->|fails 3 times| E[Label needs-Mahmoud]
  V --> R[Draft PR, fresh subagent reviews it]
  R --> I[Ready for review, CI grades it, Linear In Review]
  I --> H((Mahmoud merges = deploy))
  E --> X
  I --> X
  H -->|Fixes HEL-n| D[Linear Done]
```

## State lives in the tools, not in the agent

| State | Where |
|---|---|
| Queue and ownership | Linear status: Backlog/Todo (free), In Progress (claimed), In Review (waiting on Mahmoud), Done |
| Can an agent start it? | Linear "Next" label: `agent-ready` or `needs-Mahmoud`. Exception: the loop opens its own issue for an upkeep job that misses its target |
| Steering: on/off, focus, limits | Private Notion page "Agent loop: steering" |
| Run history | Notion database "Agent loop runs" under that page |
| Work in flight | PRs on `hel-<n>-<slug>` branches with `<!-- agent-loop -->` in the body |

Each run starts with no memory and rebuilds its picture from these. Parallel sessions
(people or other agents) share the same claim rule: never touch an In Progress issue.

## Gates and how they are enforced

| Gate | Enforced by |
|---|---|
| Merge to `main` (deploys) | Guard in loop mode blocks `gh pr merge`, the merge and auto-merge APIs and merge connector tools; GitHub branch protection |
| Push to `main`, force push, skipping hooks | Guard (always on) |
| Deploys, Render, DigitalOcean, DNS | Guard in loop mode blocks `doctl` writes, hosting CLIs, the Render, DigitalOcean and Cloudflare APIs, and hosting connector writes |
| Stripe live mode, cancelling subscriptions | Guard blocks live keys (always), and in loop mode the Stripe CLI, Stripe API and Stripe connector writes |
| Protected tables | Guard (always on) and the CI migration guard |
| Secrets in commits | Pre-commit secret scan and the CI secret scan |
| Deleting branches | Guard in loop mode |

Loop mode is on when `MAAL_AGENT_LOOP=1` is set or `.claude/loop-mode` exists (the file
is git-ignored). The playbook creates it at the start of a run, then checks that the guard
refuses a harmless probe. In cloud threads the guard comes from the `maal-guard` plugin
([tools/maal-guard-plugin](../tools/maal-guard-plugin/README.md)). Interactive sessions are
unaffected and keep asking Mahmoud before they merge. Tests: `test/agent-guard.test.js`.

## Limits

- One new PR per run and three open loop PRs by default (set on the steering page).
- One open upkeep PR at a time, inside that limit, and each upkeep job at most weekly.
- At most one open loop PR rebuilds `public/app`, because bundle rebuilds conflict.
- Three failed fix attempts on one problem, then escalate.
- The guard guards against mistakes; it is not a sandbox. CI and Mahmoud's merge stay
  the real gates.

## Running it

A Claude Code scheduled task starts a fresh cloud session on this repo with the Linear
and Notion connectors and the prompt "Run the agent-loop skill." Set the steering page's
Status to `running` to let it work, or `paused` to stop it without touching the schedule.

## When the queue is empty

Between 22 and 25 December 2026, 12 of 20 runs found nothing labelled and stopped. An idle run now
does two things: it refills the queue and runs one maintenance job from the
[`upkeep` skill](../.claude/skills/upkeep/SKILL.md), each with a number to hit.

Refilling is proposal-only by default: the run log names up to three issues that look ready
and Mahmoud labels them. With `Self-triage: on` in the steering page's Settings, the loop
labels them itself. That widens what it may start, not what it may ship: every human gate
stays where it is, and Mahmoud still merges.

## Later lanes (not built yet)

1. **Triage of new reports:** read Linear Triage issues and the Notion decision log and check
   for duplicates. Refilling from the Backlog is built (above).
2. **Reviewer:** a separate session that reviews loop PRs against `CLAUDE.md` before
   they are marked ready, so writer and grader never share a context.
3. **Post-merge check:** after Mahmoud merges, confirm the deploy is healthy
   (`/health`, changed routes) and comment on the Linear issue.
