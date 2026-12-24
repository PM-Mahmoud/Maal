# Maal — Architecture

One page. Written by a human, not an agent. This is what stops an agent from "helpfully"
restructuring the auth model or the bank-feed import flow because it looked inefficient — read this
before touching auth, session, or bank-feed code.

## Stack (actual, not aspirational)

Node.js + Express + EJS server-rendered dashboard, a small React/Vite SPA mounted at `/app`
(built to `public/app/`), PostgreSQL on Neon accessed via a single shared `pg.Pool`
(`db/pool.js`, `max: 10`, idle connections kept for 5 minutes). No Supabase, no Next.js, no ORM — plain SQL in `db/*.js` query
modules. Sessions via `express-session` + `connect-pg-simple` (Postgres-backed, table
`session`). Hosting on Render.

## Auth model

- Password auth: bcrypt (cost 12) via `routes/api.js` / `routes/auth.js`. Google OAuth via
  `routes/oauth.js`.
- Every login path (password, OTP verify, Google callback) calls
  `req.session.regenerate()` before writing `req.session.userId` — this prevents session
  fixation. If you add a new login path, it must do the same.
- Failed-login lockout: `users.locked_until` + `incrementFailedAttempts` (see `db/users.js`).
  OTP brute-force: `users.otp_attempts` / `otp_locked_until`.
- 2FA: `users.two_factor_enabled` gates a 6-digit email OTP at login.
- **No RLS.** Neon/Postgres here is accessed through a plain connection pool with no
  row-level-security policies. Every per-user table (`linked_accounts`, `transactions`,
  `goals`, `vault_files`, `advisor_sessions`, `net_worth_snapshots`, etc.) enforces ownership
  by including `WHERE user_id = $N` in the query itself — see `db/advisor.js` `getMessages()`
  for the reference pattern (fetch is scoped by both `id` and `user_id`, returns null/404 on
  mismatch rather than leaking existence). A query missing that clause is an IDOR bug.

## Bank-feed data flow

No bank-feed provider is open to members right now. The earlier open-banking and bank-feed
providers were removed, and `/app/accounts/connect` shows a "coming soon" state with the
manual account flow. Their data was removed from production on 18 Dec 2026
(`scripts/cleanup-old-build.js --bankfeed-only`). A new adapter writes its rows with
`source = 'connected'` (`PROVIDER_SOURCES` in `lib/data-quality.js`), which members can't
edit or delete apart from `include_in_net_worth`. `transactions.basiq_id` is the generic
provider transaction id column; the legacy name stays because `transactions` is protected.

What stays, ready for the next adapters:

- `lib/provider-adapter-contract.js` — the adapter manifest and method contract, with
  `test/provider-adapter-contract.test.js` using an inline fake adapter.
- `services/provider-import-job.js` — the durable import job wrapper (import runs, fenced
  writes, connection health, provider events).
- `services/provider-token-crypto.js` — encrypted provider token storage.
- `db/import-runs.js`, `db/connection-health.js`, `services/connection-health.js`,
  `GET /api/v1/import-runs/:id` and `GET /api/v1/connection-health?provider=<id>`.
- `scripts/background-worker.js` — register `<provider>_import` handlers in its `handlers` map.

### Bank feed A (Fiskil), off by default

1. **Connect:** `routes/bank-feeds.js` creates the member's provider user (or reuses their own) and sends
   them to the hosted consent page. The provider keys its users by email, so an existing one is reused only
   when it belongs to no other member, after any consents left on it are withdrawn. The id is saved in
   `provider_end_users` before the member leaves, so an abandoned consent can still be withdrawn.
2. **Callback:** nothing is stored until the provider confirms an active consent. Then an import is queued.
3. **New data:** a signed webhook (`POST /bank-feeds/bankfeed-a/webhook`) queues an import, with its message
   id as the idempotency key. `services/bankfeed-refresh-scheduler.js` also asks for a refresh and queues an
   import about once a day, so a lost webhook delays data by a day at most. History loads in stages (6 months first in the sandbox),
   so an import never deletes rows older than the oldest one the provider returned.
4. **Consent ended at the bank:** the webhook marks the connection `reauthorization_required`.
5. **Leaving:** Disconnect, Reset all my data and Delete account withdraw the consents at the provider first
   (`services/bankfeed-consents.js`); Delete account also deletes the provider's record of them. If that fails, nothing is deleted, because our row is the only handle to
   a consent that is still live.

6. **Balances:** each import copies the shared accounts into `cash_accounts`, `debts`, `super_accounts` and
   `investments` with `source = 'connected'` (`lib/bankfeed-balances.js`), which is what net worth and the score
   read. Accounts no longer shared are removed, and the member's own choices (hidden, joint) are kept. Accounts
   in another currency start hidden from net worth, because nothing converts them.
7. **End dates:** the banks and when each stops sharing are kept in `provider_connection_health.details`
   (`lib/bank-consents.js`). The daily sweep emails 14 days before (`services/bank-consent-reminders.js`).
   Renew sends the bank's existing arrangement id, which extends that permission. Without it the provider opens
   a second one, and the accounts could be counted twice.
8. **Disconnecting** deletes the accounts and transactions the bank shared. Consent that simply ends keeps them
   until the member reconnects or deletes them.

### Bank feed B (TaleFin), off by default

Built from TaleFin's wiki and not yet run against its sandbox. `services/bankfeed-b.js` says what is still a guess.

1. **Connect:** the member goes to TaleFin's page with a reference we make up: their random key
   (`provider_end_users`) plus a new random half each time. `use_cdr=true` keeps them on open banking. Without it
   TaleFin may ask for their bank username and password, and a login made that way is ignored.
2. **Webhooks:** `crawler.seed_created` gives the login number that refreshes the bank (`bankfeed_b_consents`), and
   `application.report_ready` says a report can be read (`bankfeed_b_applications`). They repeat and come in any
   order, so whichever completes the pair starts the import. TaleFin documents no signature, so a secret key in the
   webhook address is the proof of who sent it. A login number can belong to one member only, and a report is read
   only if it carries that member's reference.
3. **Reading:** the newest report of each bank gives accounts and balances, then transactions are read per account.
   Ids are worked out from the row itself, keyed per member, because TaleFin doesn't say its own stay the same.
4. **Refresh:** 15 a month per member are included, so one bank refreshes about every second day.
5. **Smart Score:** `services/bankfeed-b-score.js` stores one score per report in `bankfeed_b_scores`, only with
   `BANKFEED_B_SCORE_ENABLED`. Nothing shows it: TaleFin has not said members may see it.
6. **Leaving:** we stop reading and refreshing, and delete the data. TaleFin documents no way to withdraw the
   permission or delete its copy, so the adapter says `withdrawsAtProvider: false` and members are never offered
   it. Deleting an account also drops the login number, so ask TaleFin to remove a tester's data by hand first.

### Imports, both feeds

Imports run inside the web service in production (`services/import-runner.js`): it wakes when one is queued and
otherwise checks every 30 minutes, so an idle database can sleep. `scripts/background-worker.js` does the same
job as a separate process. Each write checks that the connection the import started with is still there and that
no newer import has started.

A provider is offered to members only if its adapter has `listBanks` (names and end dates) and `revokeConsent`,
and doesn't say `withdrawsAtProvider: false`.

A new adapter must keep every per-user query filtered by `user_id`, treat provider data as
PII until it has passed the mapping layer, and ship a deterministic mapping test.

## Where Azure OpenAI sits

`services/advisor.js` — financial education chat only. It is never in the bank-feed
data-sync path and never in the money-movement path (there is no money movement; Maal is
read-only against bank data and does not initiate transfers). RAG retrieval
(`lib/rag.js` + `knowledge_chunks`), prompt-injection guards, and `<user_preferences>` /
`<document>` XML delimiters live in `services/advisor.js` and `routes/dashboard.js`
`/ask/message` — see `CLAUDE.md` "Key architecture" for the full breakdown.

## Path of one advisor message

What happens between a member pressing send and the reply, in order. Useful when
a reply is slow or wrong: find the step first.

1. **Browser** posts to `/api/v1/advisor/stream` (or `/message`). The stream
   route answers with server-sent events, including step names and a keep-alive
   every 15 seconds.
2. **Session and limits** (`routes/api.js` `advisorMessage`): session check,
   then the per-user burst limit (20 a minute, `lib/rate-limiters.js`), then the
   monthly plan quota (`gateMonthlyAiUsage`, `lib/plan-limits.js`). A member over
   quota gets a 402 before any model is called.
3. **Short cuts**: a "watch this event" or "research" message goes to its own
   tool (`services/advisor-radar.js`, `services/advisor-research.js`).
4. **The member's data** is read from PostgreSQL, all filtered by user id:
   profile and assets, Maal Score, readable Vault documents, 30 days of
   transactions, 90 days of net-worth snapshots, goals. Advisor memory and custom
   instructions are added.
5. **Grounding**: passages from the member's own Vault documents, and knowledge
   chunks. Both rank below the financial-year constants and the member's data in
   the prompt.
6. **Reasoner call** through `services/gateway.js` (`advisor.chatRich`). The
   gateway picks the provider by role and falls back when one is missing.
7. **Verify and revise**: one blocking critique by the verifier (maths, AU
   constants, claims against the member's data) and at most one revision.
8. **Widgets**: any chart the model asked for is filled on the server from the
   member's real data (`services/advisor-widgets.js`). The model never supplies
   the figures.
9. **Reply** is sent. After it, memory is updated on a deferred, debounced job
   with the cheap model; it never delays the reply.

Slow reply: steps 6 and 7 are the model calls and dominate. Step 4 is the only
part the hosting move speeds up.

## Billing

Stripe Checkout (`routes/billing.js`), test mode by default. Webhook uses
`express.raw({ type: 'application/json' })` + `stripe.webhooks.constructEvent()` — this is
the one place a raw (non-JSON-parsed) body is required; do not wrap it in the global
`express.json()` middleware.

### Consistency and idempotency (HEL-243)

Strongly consistent, written in the request or webhook that causes them: the
member's plan, Stripe customer id, referral counts and rewards, usage quotas,
and account balances and transactions once imported. These must never be
double-counted, so each write is either an upsert on a natural key or guarded
by a key:

- Stripe webhooks: one row per event id in `stripe_webhook_events`
  (`db/stripe-events.js`). A redelivery is acknowledged without running the
  handler; a delivery that overlaps one in flight gets 409 so Stripe retries.
- Checkout: `checkoutIdempotencyKey()` in `routes/billing.js` sends Stripe a
  key built from the session parameters and the current minute.
- One membership per member: `services/membership-checkout.js` saves the Stripe
  customer before the first Checkout, refuses a second membership and closes the
  member's older open Checkouts, so two tabs can't both be paid.

Monthly/yearly switches (`POST /billing/switch`, `lib/subscription-state.js`)
change the price at once but set `trial_end` to the renewal date, so nothing is
charged until then. Treat a `trialing` subscription as a paying member.
- Bank-feed imports: `Idempotency-Key` header → `import_runs.request_key`,
  `background_jobs.idempotency_key`, and transaction upserts on the provider id.

Ask Maal chat is rate limited per user by a token bucket (`lib/token-bucket.js`,
wired as `aiLimiter`): a burst of 20, refilling at 20 a minute. Buckets live in
process memory, so the limit is per instance and resets on deploy; the monthly
plan quota in PostgreSQL is the durable cap.

Eventually consistent, safe to be minutes behind: Maal Score snapshots, daily
net-worth snapshots, advisor memory, digests, radar runs and analytics.
