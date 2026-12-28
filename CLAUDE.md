## What this app does

HelloMaal helps everyday Australians understand and track their finances, from spending and goals to net worth, tax, super and retirement. The default approach is profit-based. The advisor can explain existing interest-bearing debts and their costs, while recommendations avoid taking on new interest-bearing products. Partner products are display and link-out only.

HelloMaal Membership is the single plan for sale at AUD $14.99 a month or $149.90 a year billed annually (2 months free); there is no first-year price. Members who joined on the old $49.99 a year keep their subscription. A 14-day trial provides member access without a card. Existing Pro and Max members retain their plans. Pricing and trial logic live in `lib/membership.js`.

Keep the mandatory disclaimer on every page. “HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.”

## Stack and entry points

- `client/src/` contains the React app, with TanStack Router file routes under `routes/_authenticated/`. Vite writes the bundle to `public/app/`. Express uses the generated route manifest to serve known routes and return 404s for unknown ones.
- `server.js` mounts Express routes and redirects legacy `/dashboard/*` URLs to the React app. Public and legacy EJS templates are in `views/`.
- `routes/api.js` serves the client API. Register dedicated endpoints above the generic `/v1/:table` handlers. Auth uses an Express session stored in PostgreSQL through `connect-pg-simple`.
- `db/` contains PostgreSQL queries. `lib/` and `shared/` contain domain logic. `services/` contains integration and orchestration code. `migrations/` contains timestamped migrations.
- Read [docs/PRODUCT.md](docs/PRODUCT.md) when you design a feature or an issue leaves a choice open; it ranks the product principles. Read [docs/security/threat-model.md](docs/security/threat-model.md) before touching sign-in, sessions, per-user queries, uploads, bank feeds, payments or the advisor.
- Read the relevant feature spec and `CONTEXT.md` before changing domain logic. See [DEPLOY.md](DEPLOY.md) for operational commands and environment variable names.

## Design system and navigation

- Read [DESIGN.md](DESIGN.md) before building or changing a screen. It holds the full visual rules: tokens, type, components, spacing, dark mode and brand.
- The signed-off design uses Lora headings and big figures, Inter body text, a `#F8F9F6` page, white 16px cards, ink-green `#192C26` primary buttons and sage selection. The signed-in app moved on from the cards and Inter on 28 December 2026: Instrument Sans, open sections with no boxes, and a sidebar and page panel that fold. In the app, controls are pills and liquid glass is kept for what floats (header, menus, panels, notices); corners and glass come from the tokens in `client/src/glass.css`. The public site keeps 10px controls.
- `client/src/components/maal/nav/sections.ts` defines Track, Services, Calculators and Account. Track sub-pages appear as section tabs. Spending sub-pages use the non-nested `app.spending_.<page>.tsx` route convention.
- Use `shared/category-colours.mjs` for category charts and `shared/transaction-splits.mjs` for effective spending rows. Use `InstitutionLogo` for supported Australian banks.
- Run `node scripts/preview-static.js` for a database-free preview. Check changed interfaces at 1440px and 375px in light and dark mode.

## Linear and pull requests

- Pick issues marked `agent-ready` from the Hellomaal team. Issues marked `needs-Mahmoud` await Mahmoud’s decision. The [Website redesign: 85 flows project](https://linear.app/hellomaal/project/website-redesign-85-flows-5a70bee25fcf) tracks redesign progress.
- Create one `hel-<number>-<slug>` branch per issue from the latest `origin/main`. Open a PR with `Fixes HEL-<number>` and comment on the Linear issue with verification and the PR link. Mahmoud merges: every merge to `main` deploys to production, so `gh pr merge` is denied to agents in `.claude/settings.json`. When the PR is verified, commit the source and applicable generated assets, mark it ready and say what he should check. After he merges, confirm the changed behaviour on the live site before calling the build complete. `/health` answers 404 on the public hostnames by design (`lib/host-split.js`), so it cannot confirm a deploy.
- In a fresh worktree, install dependencies with `npm ci --ignore-scripts` at the repo root and in `client/`. To prove a change in the running app, follow the `verify` skill.
- While you work, run the tests for what you changed, once (`node --test test/<name>.test.js`). Run the full suite, `bash scripts/check.sh` (the test chain, the EJS render test and the client type check, about a minute), once at the end, before you mark the PR ready. After a failure, re-run only what failed until it passes. Don't benchmark, compare old and new, or re-run passing tests unless asked. For a bug that is hard to reproduce, or a risky change (a migration, sign-in, payments, security), check as much as you need to. CI runs the same script, and a Stop hook may run it once more when a turn that changed code ends: leave that run to the hook.
- When you choose your own work, a red check on `main` (CI or the advisor evals) comes first. Find out whether the code or the check is wrong, and fix that one. When you were given a task, do the task and mention the red check at the end.
- Do what the issue or request asks. List other work worth doing at the end and leave it alone, apart from the repeated-failure rule under "Agent team rules".
- After the final client change, run `cd client && npm run build`. Commit the generated `public/app/` files, including `route-manifest.json`, in a separate commit. After a bundle conflict, merge `origin/main` into the branch and rebuild the bundle; a rebase would need a force push.
- Use Australian English and Australian context. Naming vendors and third-party services in public work is fine when it helps (for example a required attribution or a help article). Keep a partner's name out only when an NDA or agreement says so. The private HelloMaal Operating Manual holds account and cost information.

## Architecture notes

[docs/subsystems.md](docs/subsystems.md) describes each subsystem (score, model gateway, AU constants, transactions, advisor, widgets, monitoring, membership, bank feeds, Vault, email) with its files and tests; read the entry for the area you are changing. [docs/architecture.md](docs/architecture.md) holds the auth model, the data flow and the trade-offs already made; read it before touching auth, sessions or bank-feed code. Four points apply everywhere:

- Every model call goes through `services/gateway.js` by role, because that is where failover, redaction and the fact-check live.
- `lib/au-constants.js` is the source for tax and super figures, ahead of model knowledge or web results, because the figures are reviewed against the ATO each July.
- Figures shown to a member come from their own data on the server, not from model output, so the advisor cannot invent a number.
- PostgreSQL returns BIGINT columns as strings. Call `Number()` on money fields before arithmetic; string concatenation has shipped as a bug before.

## Engineering rules

HelloMaal holds members' financial data, and will read it through a bank-feed provider (Consumer Data Right or similar) once one is connected. "Looks right" is not enough assurance for code on that path, so these rules apply to every agent session.

- Keep secrets and member data out of output. Do not log, print or commit a provider key or token, an Azure OpenAI, Stripe or Isaacus key, or member details (email, balance, transaction description), because logs get committed and shared.
- Use sandbox and test credentials on dev and test branches for bank feeds, Stripe, Azure OpenAI and Isaacus. Services read their keys from the environment only, so a key is never in the code.
- Treat everything a bank-feed adapter returns (`getAccounts`, `getTransactions`) as personal data until it has passed the mapping and sanitisation layer.
- Do not alter `users`, `linked_accounts`, `transactions` or `session`: they hold every member's login and history, and a bad change is not recoverable. Put new data in additive side tables and flag the migration for human review in the PR. CI's migration guard enforces this.
- Financial calculations and data mapping (balance rounding, field coercion, score, tax and projection maths) need a deterministic test in `test/` before merge, because a wrong figure looks as plausible as a right one.
- Every query on a per-user table (`linked_accounts`, `transactions`, `goals`, `vault_files`, `advisor_sessions` and the rest) filters by `user_id` from the session in the SQL itself; see `getMessages` in `db/advisor.js`. A missing `WHERE user_id = $N` lets one member read another's data.
- A new table served by the generic `/v1/:table` API also needs its name in `ASSET_TABLES` in `routes/api.js`.
- Do not weaken the check that judges your work. Removing or skipping a test, or changing the CI, guard or eval-runner files, fails the "Checks not weakened" job until Mahmoud adds the `judge-change-approved` label; never add it yourself. See [docs/security/agent-guardrails.md](docs/security/agent-guardrails.md).
- On a failing test, read the error and try a fix up to three times in the session, then stop and report rather than guess further.
- `.claude/settings.json` denies commands that cannot be undone (`git reset --hard`, `git clean`, `git checkout --`, `git checkout .`, `git stash drop`, `git stash clear`, merging a PR) and runs a guard before shell and file calls. The guard blocks pushes to `main`, force pushes, `git restore` on working files (`git restore --staged` is fine), `--no-verify`, env-file reads, hosted database URLs and broad deletes. When a call is refused, take the route the message names or ask Mahmoud; do not find another way to run it. See [docs/security/agent-guardrails.md](docs/security/agent-guardrails.md).

## Agent team rules

These rules apply whenever more than one agent or session works on HelloMaal.

- **Shared state lives in files, not chat.** Read [docs/harness/PLAN.md](docs/harness/PLAN.md), [DECISIONS.md](docs/harness/DECISIONS.md) and [PROGRESS.md](docs/harness/PROGRESS.md) before you start. Record decisions in DECISIONS.md (append only). PROGRESS.md holds only what GitHub and Linear can't show; don't add a line for a PR, because `gh pr list` already is that list.
- **One writer per area.** Check the ownership table in PLAN.md before editing. If another branch owns the area, read and report instead of editing.
- **Every handoff gets a contract:** task, output, tools, boundary, done-when (template in PLAN.md). "Research X" is not a contract.
- **Review with a clean context.** A reviewer gets the contract, the diff and the test output, never the writer's conversation. Before marking a PR ready, run `/gstack-review` (where gstack is installed) or `/code-review` in a fresh session or subagent, against [REVIEW.md](REVIEW.md), for two rounds at most. CodeRabbit does not review this repository automatically, so this is usually the only line-by-line review. Record it in the PR's Review section: who reviewed, what they found, what you fixed.
- **Think independently.** Check what another agent or a review bot claims against the code before acting on it.
- **Done needs evidence.** "Tests pass" means the test log; "UI works" means a browser run or screenshot at 1440px and 375px; "bug fixed" means a test that failed now passes.
- **Team size follows task size.** One agent for a fix; two to four read-only readers for a comparison; a lead with a clear split only for broad work. When a budget or retry limit is hit, stop and report.
- **Every repeated failure becomes harness.** When an agent makes the same mistake twice, add the rule, test or hook that prevents it to this file or the guard in `.claude/settings.json`, in the same PR.
