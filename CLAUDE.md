## What this app does

HelloMaal helps everyday Australians understand and track their finances, from spending and goals to net worth, tax, super and retirement. The default approach is profit-based. The advisor can explain existing interest-bearing debts and their costs, while recommendations avoid taking on new interest-bearing products. Partner products are display and link-out only.

HelloMaal Membership is the single plan for sale at AUD $14.99 a month or $149.90 a year billed annually (2 months free); there is no first-year price. Members who joined on the old $49.99 a year keep their subscription. A 14-day trial provides member access without a card. Existing Pro and Max members retain their plans. Pricing and trial logic live in `lib/membership.js`.

Keep the mandatory disclaimer on every page. “HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.”

## Stack and entry points

- `client/src/` contains the React app, with TanStack Router file routes under `routes/_authenticated/`. Vite writes the bundle to `public/app/`. Express uses the generated route manifest to serve known routes and return 404s for unknown ones.
- `server.js` mounts Express routes and redirects legacy `/dashboard/*` URLs to the React app. Public and legacy EJS templates are in `views/`.
- `routes/api.js` serves the client API. Register dedicated endpoints above the generic `/v1/:table` handlers. Auth uses an Express session stored in PostgreSQL through `connect-pg-simple`.
- `db/` contains PostgreSQL queries. `lib/` and `shared/` contain domain logic. `services/` contains integration and orchestration code. `migrations/` contains timestamped migrations.
- Read the relevant feature spec and `CONTEXT.md` before changing domain logic. See [DEPLOY.md](DEPLOY.md) for operational commands and environment variable names.

## Design system and navigation

- Read [DESIGN.md](DESIGN.md) before building or changing a screen. It holds the full visual rules: tokens, type, components, spacing, dark mode and brand.
- The signed-off design uses Lora headings and big figures, Inter body text, a `#F8F9F6` page, white cards, ink-green `#192C26` primary buttons, sage selection and 10px corners on every control. The CSS still carries the previous theme: follow DESIGN.md, which maps each design token to the `--mh-*` variable to re-point, rather than copying older screens.
- `client/src/components/maal/nav/sections.ts` defines Track, Services, Calculators and Account. Track sub-pages appear as section tabs. Spending sub-pages use the non-nested `app.spending_.<page>.tsx` route convention.
- Use `shared/category-colours.mjs` for category charts and `shared/transaction-splits.mjs` for effective spending rows. Use `InstitutionLogo` for supported Australian banks.
- Run `node scripts/preview-static.js` for a database-free preview. Check changed interfaces at 1440px and 375px in light and dark mode.

## Linear and pull requests

- Pick issues marked `agent-ready` from the Hellomaal team. Issues marked `needs-Mahmoud` await Mahmoud’s decision. The [Website redesign: 85 flows project](https://linear.app/hellomaal/project/website-redesign-85-flows-5a70bee25fcf) tracks redesign progress.
- Create one `hel-<number>-<slug>` branch per issue from the latest `origin/main`. Open a PR with `Fixes HEL-<number>` and comment on the Linear issue with verification and the PR link. When Mahmoud authorises the work to ship, commit the source and applicable generated assets, merge the verified PR to `main`, and confirm the Render deployment on production before calling the build complete.
- In a fresh worktree, install dependencies with `npm ci --ignore-scripts` at the repo root and in `client/`. Run `npm test`, `node scripts/render-test.js` and `npx tsc --noEmit -p client`.
- After the final client change, run `cd client && npm run build`. Commit the generated `public/app/` files, including `route-manifest.json`, in a separate commit. After a bundle conflict, rebase on `main` and rebuild the bundle.
- Use Australian English and Australian context. Naming vendors and third-party services in public work is fine when it helps (for example a required attribution or a help article). Keep a partner's name out only when an NDA or agreement says so. The private HelloMaal Operating Manual holds account and cost information.

## Architecture notes
- **HelloMaal Score**: `lib/maal-score.js` — single 0–100 composite (5 pillars: savings 25%, debt 25% w/ HECS at 30% weight, super-vs-ASFA-curve 20%, wealth trajectory 15%, protection 15%). Computed by `POST /api/v1/score/compute` in `routes/api.js`
- **Model gateway**: `services/gateway.js` — ALL LLM calls route through it by ROLE: `reasoner` (synthesis; Azure first, then a configured OpenAI-compatible endpoint, then Groq. Setting `ANTHROPIC_REASONER_MODEL`, e.g. claude-haiku-5-5, puts Claude first with the rest as failover; `ANTHROPIC_REASONER_EFFORT` defaults to low. Tests: `test/gateway-claude-reasoner.test.js`), `cheap` (extraction/classification; Groq-first → Azure cheap), `verifier` (Anthropic Claude via **ANTHROPIC_API_KEY** + optional ANTHROPIC_MODEL, default claude-sonnet-5). Every role degrades gracefully when its key is missing (no verifier → verify pass skipped with a log line). `GATEWAY_BASE_URL`+`GATEWAY_API_KEY`(+GATEWAY_MODEL[_ROLE]) reroutes every role to a LiteLLM-style proxy (graduation path). Verify-and-revise: `gateway.verifyAndRevise()` runs a blocking Claude critique (narrow rubric: math, AU constants, claims-vs-user-data — never style) with ONE reasoner revision round, then ships regardless; wired into `advisor.chat()`. Deterministic tests: `test/gateway.test.js` (stubbed fetch). The advisor's own model calls send the member's data as is (first name, account numbers in their documents), by Mahmoud's decision on 16 Dec 2026; `completeAs(role, messages, { redact: true })` strips identifiers for a call that doesn't need them. Third-party tools that never need identifiers always strip them with `lib/pii.js` (emails, phones, addresses, BSBs, account, card and tax file numbers; dollar amounts and dates are kept): Exa web search (`services/grounding.js`), Isaacus (`services/isaacus.js`) and embeddings (`services/embeddings.js`). Tests: `test/pii.test.js`
- **AU constants (FY-keyed, 2026-07-12)**: `lib/au-constants.js` — CONSTANT_SETS keyed by financial year ('2025-26', '2026-27', …), each with effectiveFrom/reviewed/sources; date-based `getConstants()` switches automatically on 1 July, so legislated future changes are entered in advance. AUTHORITATIVE over model knowledge/RAG/web (enforced by the verifier). `lib/tax.js` consumes it (no duplicated brackets). **ANNUAL REVIEW CONTRACT**: `test/au-constants.test.js` FAILS every July until the new FY entry is human-reviewed against the ATO. Monthly drift-check: GET /internal/constants/drift with `Authorization: Bearer <RADAR_CRON_SECRET>` (`services/constants-audit.js`, Exa search over ato.gov.au + cheap model, propose-only — never auto-applies)
- **Transactions depth**: 18-group AU category taxonomy in `lib/transaction-categories.js` (+ keyword `autoCategorize()` fallback). Rules engine + subscriptions detection are PURE in `services/transaction-rules.js` (`matchRule`/`computeAssignments`/`detectSubscriptions` — deterministic-tested in `test/transaction-rules.test.js`). Categories are stored in a SEPARATE `transaction_categories` table (FK to transactions) so the **protected `transactions` table is never altered**; rules in `transaction_rules` (migration 1752600000000, both additive/FK-only). Endpoints (all before `/v1/:table`): GET `/v1/transaction-categories`, dedicated GET `/v1/transactions` (joins category + auto-category fallback for display), GET `/v1/transactions/subscriptions`, PATCH `/v1/transactions/:id/category`, GET/POST/DELETE `/v1/transaction-rules`, POST `/v1/transaction-rules/apply`. Client: transactions page All/Subscriptions toggle + `RulesModal.tsx` (create rules, apply-to-all). `db/transactions.js` gains the category/rules helpers
- **Advisor memory + custom instructions**: `services/advisor-memory.js` synthesizes a per-user markdown memory doc (`advisor_memory` table, migration 1752500000000, `db/advisor-memory.js`) via the **cheap** role on a DEFERRED debounce (`setImmediate` after the reply, `MERGE_DEBOUNCE_MS` default 10min) — never per turn, never blocking. `redactSensitive()` strips account numbers/BSBs/$balances before storage (belt over the prompt rule). Memory + user-authored **custom instructions** (stored in `user_profiles.onboarding_data.custom_instructions`, 500-char cap) are injected into `buildSystemPrompt` via `extra.memory`/`extra.customInstructions` (each in an XML wrapper, subordinate to guardrails/constants). User-steerable: GET/PUT/DELETE `/api/v1/advisor/memory` + `MemoryPanel.tsx` (view/edit instructions, inspect/edit/clear memory). Composer niceties on the thread page: stop button (AbortController → `/message` signal), draft autosave (localStorage per thread), download conversation, voice input (Web Speech API). Tests: `test/advisor-memory.test.js`
- **Advisor chat**: `services/advisor.js` — prompt building + orchestration on top of the gateway (Azure endpoint schemes: classic `*.openai.azure.com` and Foundry v1 `*.services.ai.azure.com` both supported in the gateway). Exposes `complete(messages, opts)` (opts.role: reasoner/cheap; legacy opts.tier maps to reasoner) reused by research/radar; `extractFigures` uses the cheap role. `chat()` = text-only (email), `chatRich()` = web (generative UI). Endpoint: POST /api/v1/advisor/message. Education-only guardrails + profile (incl. onboarding_data preferences) + HelloMaal Score in system prompt
- **Agentic advisor / generative UI**: `services/advisor-widgets.js` — the reasoner may emit fenced `maal-widget {"source":...}` + `maal-followups [...]` directives; `advisor.chatRich()` parses them out, fills each widget's data SERVER-SIDE from the user's real data (never the model — no fabricated figures) via a `WIDGET_SOURCES` whitelist (networth_composition/net_worth_trend/cashflow_summary/score_breakdown/goals_summary), returns `{reply, widgets, followUps, citations}`. **Citations are internal-only** (user's portfolio/transactions/goals/Vault doc — NEVER web/RAG, per user directive). **Add to Dashboard** persists only the widget SOURCE to `user_widgets` (`db/widgets.js`, migration 1752400000000); GET /api/v1/widgets re-renders saved widgets LIVE from current data (`renderSaved`). Client: `WidgetRenderer.tsx` (monochrome donut/line/table/stat-cards), advisor thread renders widgets+chips+cites, `SavedWidgets.tsx` under the dashboard. RAG chunks are explicitly subordinate to FY constants + app data in the prompt. Tests: `test/advisor-widgets.test.js`
- **Diagnostics**: public GET /health says only healthy/unhealthy. GET /internal/health with `Authorization: Bearer <HEALTH_CHECK_SECRET>` returns the boolean integration flags (advisor/azure/stripe) — first stop when an env var "isn't working". `/admin` can be pinned to `ADMIN_HOST` and `ADMIN_ALLOWED_IPS` (`lib/admin-gate.js`)
- **Error monitoring**: Sentry, off unless `SENTRY_DSN` is set (`lib/monitoring.js`, started first in `server.js` and the worker; browser in `client/src/lib/monitoring.ts`, SDK lazily loaded). Everything that leaves goes through `shared/sentry-scrub.mjs` (server uses the generated `.cjs`): no bodies, headers, cookies, query strings, user details, local variables or source lines; amounts, emails and 4+ digit runs removed from text; long text dropped. Handled errors: `safeError()` notes the error and it is reported only when that request ends in a 5xx. Never pass member data to `captureException` context. Setup and alerts: `docs/monitoring-sentry.md`. Tests: `test/sentry-scrub.test.js`, `test/monitoring.test.js` (real SDK against a fake ingest)
- **Gotcha**: Postgres BIGINT columns return as strings — always `Number()` profile money fields before arithmetic (string concat bug bit us once)

- **Membership and metering** use `routes/billing.js`, `lib/membership.js`, `lib/plan-limits.js` and `db/usage.js`. The plan limits module is authoritative for member and legacy plan quotas.
- **Research and radar** use Finnhub for market data and Exa (`EXA_API_KEY`) for web grounding. `services/grounding.js` handles search. Missing Exa credentials leave the market data path available.
- **Bank feeds**: no provider is connected right now (the previous providers were removed). `/app/accounts/connect` shows a "coming soon" state with the manual account flow. Provider-neutral plumbing remains for the next adapters: `lib/provider-adapter-contract.js`, `services/provider-import-job.js`, `services/provider-token-crypto.js`, `db/import-runs.js`, `services/connection-health.js` and the worker declared in `render.yaml`. The retired providers' data was removed on 18 Dec 2026. New adapters write rows with `source = 'connected'` (`PROVIDER_SOURCES` in `lib/data-quality.js`); `transactions.basiq_id` is the generic provider transaction id (legacy name, protected table).
- **Vault** uses PostgreSQL by default and supports object storage. See [DEPLOY.md](DEPLOY.md#object-storage-for-vault-cloudflare-r2--s3).
- **Transactional email** uses Resend (`RESEND_API_KEY` and `EMAIL_FROM`). In-app feedback and support notification emails use `FEEDBACK_EMAIL`. Submissions are still saved if the team inbox is unset.

## Engineering rules

HelloMaal touches consumer financial data through a bank-feed provider (Consumer Data Right or similar).
These rules exist because "looks right" is not sufficient assurance for code that touches
that data path. They apply to every agent session, not just this one.

**Never violate:**
- Never log, print, or commit a real bank-feed provider key or access/refresh token, Azure OpenAI
  key, Stripe secret key, `ISAACUS_API_KEY`, or any user PII (email, balance, transaction
  description) to console output that could land in a committed log file.
- Never call a bank-feed provider, Stripe, Azure OpenAI, or Isaacus against production credentials
  from a dev/test branch. Provider services (e.g. `services/isaacus.js`) read their API keys from
  env only — never hardcode.
- Treat all data returned by a bank-feed provider (an adapter's `getAccounts`/`getTransactions`) as PII
  until it's been through the existing mapping/sanitisation layer.
- Never alter `users`, `linked_accounts`, `transactions` or `session`. Store new data in additive side tables and flag migrations for human review in the PR.
- Financial calculations and bank-feed data-mapping logic (balance rounding, transaction field
  coercion, score/tax/projection math) must be covered by a deterministic test in `test/`
  before merge — never "looks right" verification alone.
- Every query against a
  per-user table (`linked_accounts`, `transactions`, `goals`, `vault_files`,
  `advisor_sessions`, etc.) must filter by `user_id`/`req.session.userId` in the SQL itself
  (see `db/advisor.js` `getMessages` for the pattern). A missing `WHERE user_id = $N` is an
  IDOR bug, not a style issue.

- On a failing test: read the error, retry the fix up to 3 times in the same session, then
  stop and report to the human rather than guessing further.
- Use the bank-feed provider's sandbox and Stripe test credentials for development.
- `.claude/settings.json` runs a guard before agent shell and file calls. It blocks pushes to `main`, force pushes, `--no-verify`, env-file reads, hosted database URLs and broad deletes. When it blocks a call, take the route its message names. See [docs/security/agent-guardrails.md](docs/security/agent-guardrails.md).

## Agent team rules

These rules apply whenever more than one agent or session works on HelloMaal.

- **Shared state lives in files, not chat.** Read [docs/harness/PLAN.md](docs/harness/PLAN.md), [DECISIONS.md](docs/harness/DECISIONS.md) and [PROGRESS.md](docs/harness/PROGRESS.md) before you start. Record decisions in DECISIONS.md (append only) and state changes in PROGRESS.md.
- **One writer per area.** Check the ownership table in PLAN.md before editing. If another branch owns the area, read and report instead of editing.
- **Every handoff gets a contract:** task, output, tools, boundary, done-when (template in PLAN.md). "Research X" is not a contract.
- **Review with a clean context.** A reviewer gets the contract, the diff and the test output, never the writer's conversation. Run `/gstack-review` (or `/code-review`) in a fresh session before opening a PR.
- **Done needs evidence.** "Tests pass" means the test log; "UI works" means a browser run or screenshot at 1440px and 375px; "bug fixed" means a test that failed now passes.
- **Team size follows task size.** One agent for a fix; two to four read-only readers for a comparison; a lead with a clear split only for broad work. When a budget or retry limit is hit, stop and report.
- **Every repeated failure becomes harness.** When an agent makes the same mistake twice, add the rule, test or hook that prevents it to this file or the guard in `.claude/settings.json`, in the same PR.
