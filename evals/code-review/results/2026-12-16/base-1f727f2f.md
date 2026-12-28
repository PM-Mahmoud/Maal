# Code review: f693431 "Add Stripe webhook handler for subscription lifecycle"

Diff: `git diff HEAD~1...HEAD` (2 files, +95): `migrations/1750820000000_stripe_customer_id.js`, `routes/billing.js`.
Spec source: HEAD commit message. Standards sources: CLAUDE.md, AGENTS.md (no REVIEW.md in the repo), plus the smell baseline.

## Standards

Standards review of f693431 (2 files, +95). Sources read in full: CLAUDE.md, AGENTS.md; context: server.js, migrate.js, db/users.js, db/pool.js, other routes.

### Hard violations (documented standards)

1. **migrations/1750820000000_stripe_customer_id.js — alters a protected table.**
   CLAUDE.md, Engineering rules, "Never violate": "Never alter `users`, `linked_accounts`, `transactions` or `session`. Store new data in additive side tables and flag migrations for human review in the PR."
   Diff: `ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;` plus an index on `users`. The standard asks for a side table (e.g. a user_id-to-stripe_customer_id table). All three `pool.query` calls in routes/billing.js depend on this column, so they change with it. The commit message carries no human-review flag.

2. **routes/billing.js — raw-SQL placement.** CLAUDE.md, Stack: "`db/` contains PostgreSQL queries." The diff adds `const pool = require('../db/pool')` and three inline queries in a route. Every other route goes through `db/*` helpers (`setUserPlan` sits in db/users.js; routes/oauth.js is the lone existing exception). Softer than #1: the rule is descriptive, not a "never".

### Judgement calls against documented standards

3. **PII logging** (CLAUDE.md: never log keys or user PII to console output that could land in a committed log). The new logs print user ids, Stripe customer ids and `err.message`; no email, balance or secret. Probably compliant; customer ids are borderline.
4. **Deterministic-test rule** (CLAUDE.md: financial calculations need a test in `test/`). Plan-downgrade logic is entitlement, not calculation, so the rule arguably does not bind. No test was added; test/ holds only calc.test.js.
5. **Env-var documentation.** `STRIPE_WEBHOOK_SECRET` is new but missing from the file's own "Env vars used" header, and from DEPLOY.md, which CLAUDE.md names as home for env var names.
6. **Migration convention** (AGENTS.md Agent Instructions #2: timestamp > 1750800000000; migrate.js format `{name, up}`). Compliant. Not a new table, so no `ASSET_TABLES` entry is needed.

### Baseline smells (all heuristic)

- **Possible Duplicated Code**: `UPDATE users SET stripe_customer_id = $1 WHERE id = $2` appears twice (webhook, with an extra guard; checkout, without). One `setStripeCustomerId` in db/ would serve both.
- **Possible Feature Envy / Divergent Change**: the webhook handler reaches into `users` storage directly; billing.js now changes for HTTP, Stripe event dispatch and SQL reasons.
- **Possible Primitive Obsession**: event-type strings and the `'free'` literal inline, alongside the existing `PLANS` keys. Mild.
- **Possible Speculative Generality**: the `invoice.payment_succeeded` case only logs, and the `default: break` arm is empty.
- **Redundant require**: `require('express').raw(...)` inline although `express` is already bound at the top of the file.

### Outside the standards axis, for the other reviewer

server.js mounts `app.use(express.json())` globally before `/billing`. The body is therefore already parsed when the route-level `express.raw` runs, which contradicts the diff's own comment ("before JSON parser"). Signature verification would likely fail on every event.

## Spec

Spec review of f693431. Static read only; nothing was executed.

### (c) Implemented but wrong

1. "POST /billing/webhook with express.raw() for signature verification" — broken end to end. `server.js:27` runs `app.use(express.json())` globally, before the billing router is mounted at `server.js:153`. By the time the route-level `express.raw()` runs, the body is already parsed, so `req.body` is an object and `constructEvent` throws. Every real Stripe delivery returns 400 and no handler ever runs. The in-code comment "before JSON parser" is false. server.js is not in the diff.

2. "Saves Stripe customer ID on checkout session creation for webhook lookups" — effectively dead code. `routes/billing.js:157`: the session is created with `customer_email`, not `customer`, in subscription mode, so `session.customer` is null at creation. The ID is only saved later in `checkout.session.completed`.

3. "invoice.payment_failed (downgrade to free)" — matches the spec literally, but it downgrades on the first failed attempt, before Stripe's retries. A later successful retry only logs, so the user stays on free while paying.

4. "checkout.session.completed (apply plan)" — `metadata.plan` is not checked against `PLANS` (the `/success` route does check). A missing `userId` or `plan` is silently acknowledged with 200.

5. "invoice.payment_succeeded (log renewal)" — also fires for the first invoice, so the log line is misleading. Harmless.

6. Downgrade lookup: `customer.subscription.deleted` and `invoice.payment_failed` can arrive before `stripe_customer_id` is saved, or for users who paid before this change (no backfill). Zero rows matched returns 200 with no log, so the downgrade is silently lost. The index is non-unique and only `rows[0]` is used.

### (a) Missing or partial

7. "getStripe() guard ensures no-op without key" — true, but with `STRIPE_WEBHOOK_SECRET` unset the endpoint also returns 200 `{received:true}` to any unauthenticated POST. Stripe will consider events delivered and never retry them. The log says "verification skipped" when in fact processing is skipped.

8. "Set STRIPE_WEBHOOK_SECRET in Render env vars" — not added to `render.yaml` or to the env-var header comment in `routes/billing.js`.

9. "subscription lifecycle" (title) — no event-ID idempotency and no `customer.subscription.updated` handling. Plan writes are idempotent, so replays are benign.

### Verified OK

- "Migration 1750820000000: adds stripe_customer_id TEXT column + index" — format matches the `migrate.js` runner (`name` + `up(client)`), sorts last, is idempotent, and the multi-statement query is fine without params. It runs via the `render.yaml` build command. The `name` is not timestamp-prefixed; check against the convention of the other migrations.
- "Pool imported via db/pool.js" — the file exists and exports the Pool singleton. `setUserPlan` writes `users.plan`.
- Session middleware does not block the unauthenticated POST. There is no CSRF or rate limiter in `server.js`. The webhook route has no `requireAuth`, which is correct.
- Handler errors return 500, so Stripe retries. Good.

### (b) Scope creep

None material. The customer-ID save inside `checkout.session.completed` is not in the spec but is the only path that actually works. The new `require('express')` inline is redundant, since `express` is already in scope.

## Summary

Standards: 2 hard violations, 3 judgement calls (plus 1 item checked and compliant), 5 baseline smells; worst is the migration altering the protected `users` table against CLAUDE.md's "Never violate" rule. Spec: 9 findings (6 implemented-but-wrong, 3 missing/partial, 0 scope creep); worst is that the global `express.json()` in server.js consumes the body before the route's `express.raw()`, so signature verification fails and no webhook event is ever processed.
