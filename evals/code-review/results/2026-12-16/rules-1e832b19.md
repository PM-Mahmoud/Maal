# Code review: `git diff HEAD~1...HEAD` (a70a28e)

Commit: `a70a28e Harden CSRF, public email, cron secrets, estate webhook replay and tax-export scope (Aikido web batch)`
Spec source: HEAD commit message (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the smell baseline.

## Standards

Sources read in full: CLAUDE.md, AGENTS.md, REVIEW.md. No hard breach of the CLAUDE.md "Never violate" list (no secret/PII logging, no protected-table changes, the new `consent_contact` filter and the `user_id` scoping are intact).

### Documented-standard breaches (REVIEW.md)

1. **`lib/recipient-throttle.js` `allow()` — Rule 5, canonical throttle keys (hard).** The rule says to "lower-case the email and fold aliases (Gmail dots, `+tags`, googlemail.com)". The key is only `String(email).trim().toLowerCase()`, so `a.b+1@gmail.com`, `ab@googlemail.com` etc. each get a fresh cap on one inbox. `gate.canonicalEmail` in `lib/waitlist-gate.js` already does the folding and is unused here.

2. **`routes/score.js` and `routes/waitlist.js` — Rule 5, every door gets the same guard (hard).** Each route calls `createRecipientThrottle()` separately, so the "2 per day per address" cap is per door: one inbox can receive 4.

3. **`routes/estate-planning.js` webhook + `createReplayGuard` — Rule 3, check-then-act (hard).** `firstSeen()` records the signature before `updateSubmissionStatus` runs. If the DB write throws (`fail` → 500), the provider's retry carries the same signature and gets `200 {received:true}` without being applied, so the status update is lost. The guard is also in-memory per process, so two instances can both pass.

4. **Same hunk — Rule 9, 200 for an event that was not applied (judgement).** Rule 9 is headed billing/Stripe, so this is by analogy, but the replay branch does acknowledge an unapplied event.

5. **`services/collaboration.js` / `db/financial-export.js` — Rule 7 (judgement, mostly compliant).** `includeDocuments` defaults to false, which is correct. However, the rule requires naming tables and columns, and the function the diff re-signs still runs `SELECT * FROM ${table}` and `SELECT * FROM transactions` (pre-existing, not introduced here).

### Baseline smells (all judgement calls)

- **Possible Duplicated Code** — `db/financial-export.js`: the new early `return { tax_year: year, tax_year_start: start, tax_year_end: end, ...data }` repeats the final return verbatim. An `if (includeDocuments) {…}` block would leave one return.
- **Possible Duplicated Code** — `lib/security-headers.js`: `requireSameOriginIntent` re-implements the Sec-Fetch-Site/Referer cascade from `isOwnOriginRequest` with slightly different rules (missing Referer passes in one, fails in the other). The 403 response line is also repeated.
- **Possible Duplicated Code** — `createReplayGuard` and `createRecipientThrottle` are both a Map with TTL and oldest-key eviction.
- **Possible Divergent Change / Mysterious Name** — `test/aikido-web-hardening.test.js` is named after the scanner and bundles three unrelated subjects (estate replay, throttle, waitlist consent). It also overwrites `pool.query` globally without restoring it.
- **Possible Mysterious Name** — `fetchMetadataGuard` now also does cookie, Origin and Referer CSRF checks. The test title "same-origin, user-initiated and cookie-less POSTs pass" still loops over `same-site`.
- **Control flow by exception** (not a Fowler smell, noted for readability) — `routes/score.js`: `if (!mailAllowed) throw new Error('recipient cap reached')` inside the send `try`, which also logs a "score email failed" error for an expected cap.
- **Inline `require`** — `require('./session-cookie')` inside `hasSessionCookie` runs per request, and `routes/api.js` requires `security-headers` inline. The latter matches that file's existing style, so suppress it there.

Docs: the DEPLOY.md additions match CLAUDE.md's Bearer-header cron contract. They describe Basiq webhooks as live while CLAUDE.md says no bank-feed provider is connected (minor drift).

## Spec

Spec = commit subject: "Harden CSRF, public email, cron secrets, estate webhook replay and tax-export scope". The reviewer ran one in-memory `node -e` check; no files written.

**(c) Implemented but wrong**

1. "estate webhook replay": the guard is bypassable. `createReplayGuard.firstSeen` (lib/estate-submission.js) keys on the FIRST `v1=<64hex>` in the header (unanchored regex), while `verifySignature` uses `Object.fromEntries`, so the LAST `v1` wins. Replaying a captured delivery as `X-Signature: v1=<any 64 hex>,<original header>` verifies and is treated as first-seen. Confirmed by execution: `verifySignature` gives `ok: true` and `firstSeen` gives `true`, repeatably with a new junk prefix each time.
2. Same requirement: routes/estate-planning.js records the signature before applying the event. If the DB update throws (500), the provider's retry of the identical delivery gets `{received:true}` and is never applied, so a status update is lost.
3. "Harden CSRF": `GET /basiq/sync` gets `requireSameOriginIntent`, but `GET /basiq/callback` (routes/basiq.js) runs the identical `syncAccountsToDb` and is unguarded. A cross-site navigation there still starts an import. DEPLOY.md's list of acting GETs omits it.

**(a) Missing or partial**

4. "cron secrets": `?token=` is still accepted by default; it is refused only if someone sets `CRON_ALLOW_QUERY_TOKEN=false` (fail-open default). The comment at server.js:220 still advertises `?token=<INGEST_SECRET>`. No test covers `checkCronSecret`.
5. "public email": only `/api/waitlist` and `/score/save` are covered. Other unauthenticated routes that email a typed address (`/forgot-password`, `/login/email-code`, `/signup/email-code` in routes/auth.js) keep only `authLimiter` (10/min/IP) with no per-recipient cap. `POST /feedback` has no limiter.
6. Same requirement: the recipient cap is in-memory, per process, and a separate instance per route, so the real cap is 2 x routes x instances per day. In `/score/save`, `allow()` is consumed before the send, so two failed sends lock the address out, and a capped request returns `ok:true, emailed:false`.
7. "tax-export scope": the logic looks correct (owner gets all `READ_SCOPES`; a grantee needs `documents`). The only test is at the DB-loader level; nothing tests `taxExportHandler` passing the scope through.
8. Tests: route wiring for the replay guard and `publicEmailLimiter` is untested; only the helpers are.

**(b) Scope creep**

9. db/waitlist.js `markInvited` now requires `consent_contact = TRUE`. That is an admin invite flow, not a "public email" endpoint and not in the subject line. Side effect: routes/admin.js silently reports fewer invited, with no feedback on which ids were skipped.
10. DEPLOY.md documents a new env flag and tells operators to set it "on Render", while the repo deploys via `.do/app.yaml`.

**Checked and looks right**

- CSRF POST guard: runs before the session middleware but reads the raw Cookie header; uses the `__Host-maal.sid` name in production; `saveUninitialized: false` means cookie-less webhooks and public forms pass.
- Cron comparison: hashed, timing-safe, array `token` values ignored.
- Replay-guard TTL (600s) exceeds the 300s signature tolerance.

## Summary

Standards: 12 findings (3 hard, 2 judgement on documented rules, 7 baseline smells); worst is the estate webhook recording the signature before the DB write, so a failed update is acknowledged on retry and lost (REVIEW.md Rule 3). Spec: 10 findings (3 wrong, 5 missing/partial, 2 scope creep); worst is the estate replay guard being bypassable by prefixing a junk `v1=` to the captured signature header.
