# Code review — ecff11a "Implement Build 9 extensibility" (`git diff HEAD~1...HEAD`)

Fixed point: `HEAD~1` (ef14457 "base"). Commits reviewed: ecff11a "Implement Build 9 extensibility". Spec source: the HEAD commit message (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the skill's smell baseline. Both axes were run by separate sub-agents; findings are from reading the code (nothing was executed; `node test/extensibility.test.js` could not run because `pg` is not installed).

## Standards

Sources read in full: CLAUDE.md, AGENTS.md, REVIEW.md. Nothing was run; findings are from reading.

### Hard violations (documented standards)

1. **REVIEW.md §1 (per-account caps, enforced in the insert)** — no cap on anything creatable:
   - `db/extensibility.js:45` `createApiToken`, `:78` `createRule`, `:114` `createWebhook` are plain INSERTs.
   - Fan-out is unbounded: `services/extensibility.js:82` loops over every rule and `:103` runs `Promise.all` over every webhook per event.
   - `webhook_deliveries.payload` and `automation_rule_runs.event_payload` store the whole event with no size bound (`migrations/1756200000000_build9_extensibility.js:10,17`).

2. **REVIEW.md §5 (every door to a secret gets the same guard)** — bearer-token auth (`services/extensibility.js:146`, used at `routes/extensibility.js:11` and `services/financial-export.js:21`) has no rate limit or lockout. Login uses `authLimiter` (`routes/api.js:30`). The token door now reaches the full financial export.

3. **REVIEW.md §4 (type-check and length-cap inputs; failures are 400)**:
   - `lib/extensibility.js:83-94` and `routes/extensibility.js:107` coerce with `String()` rather than checking the type.
   - `condition`, `action` (body, data) and `condition.value` are stored with no size cap (`lib/extensibility.js:88-95`).
   - Webhook URL and events have no length cap (`lib/extensibility.js:98`).
   - Non-numeric `:id` reaches a bigint column: a 500 at `routes/extensibility.js:93,118,137`, and a misleading 400 at `:84`.
   - A non-string `event_type` query goes straight to SQL (`routes/extensibility.js:69`).

4. **CLAUDE.md "every query against a per-user table must filter by user_id in the SQL"** — `db/extensibility.js:148-153` `updateWebhookDelivery` uses `WHERE id=$1` only, though the table has `user_id`. (`:74` also updates by id only, but that row was just authenticated.)

5. **CLAUDE.md "Never alter `users`… flag migrations for human review"** — `migrations/1756200000000_build9_extensibility.js:26-30` blocks UPDATE and DELETE on `activity_ledger`. Its foreign keys to `users` are `ON DELETE SET NULL` (`migrations/1756000000000_collaboration_extensibility.js:33-34`), which is an UPDATE. So `deleteUser` (`db/users.js:113`) will raise for any user with ledger rows, breaking account deletion. No review flag in the commit, and no `down`.

6. **REVIEW.md §2 (bound work per request)** — `services/extensibility.js:55` reads the whole webhook response with `response.text()` before slicing to 500 characters. The 5-second timer is cleared at `:53`, before the body is read.

7. **CLAUDE.md "never log… PII"** (borderline) — `lib/extensibility.js:37` stores webhook secrets as `plain:` when no key is set outside production. `:28` silently falls back to `SESSION_SECRET` as the encryption key.

### Judgement calls (baseline smells)

- **Possible Duplicated Code** — `routes/extensibility.js:22-60` re-implements the `/v1/notifications*` and `/v1/notification-prefs` handlers that remain in `routes/api.js:479-511`. `server.js:397` mounts the new router first, so the old ones are dead. The guard `if (!req.session.userId) return res.status(401)…` repeats nine times (`routes/extensibility.js:68-117`) alongside the `principal()` helper. The scope allow-list sits in both `lib/extensibility.js:5` and the helper.
- **Possible Middle Man / Speculative Generality** — `services/extensibility.js:133-137` re-exports lib validators so that routes call `service.validateRuleInput`. `verifyWebhook` and `RULE_ACTIONS` as a list have one use or value. `lib/extensibility.js:133` accepts both `condition_path` and `conditionPath`.
- **Possible Mysterious Name** — `d` and `bodyData` (`routes/extensibility.js:20,54`); `principal()` returns a value named `user`.
- **Possible Divergent Change** — `routes/extensibility.js` mixes notifications, preferences, rules, tokens and webhooks, with inconsistent auth: rules and tokens are session-only, the rest accept tokens.
- **Test fidelity** — the mock store in `test/extensibility.test.js:54,60` takes `(ruleId, eventId)` but the real signature is `(userId, ruleId, eventId, event)`. The dedupe assertions pass by accident, and the SQL scoping is untested.

## Spec

Spec (quoted for every finding): **"Implement Build 9 extensibility"**. Interpreted via `docs/functional-build-roadmap.md:96-99` (Build 9.1–9.4), which the diff ticks `[x]`.

Verification limit: `node test/extensibility.test.js` could not run here (`pg` not installed); findings are from reading code.

### (a) Missing / partial
- **9.3 "complete activity ledger for sensitive operations"** — not complete. `recordActivity` is called only from `routes/extensibility.js` and `services/financial-export.js:28`; no login, password reset, admin, billing, sharing or account deletion call sites. The roadmap itself concedes this (`docs/functional-build-roadmap.md:108-111`) while marking 9.3 done.
- **9.1 "reusable notification service"** — `notify()` (`services/extensibility.js:120`) has no callers; no email/push fan-out; preferences are never consulted before creating a notification.
- **9.2 "event/condition rules engine"** — only `export.created` is ever published (`services/financial-export.js:29`). `data.updated`, `access.changed` (`lib/extensibility.js:4`) are never emitted, so rules on them never fire. Only one action type, single condition.
- **9.4 webhooks** — no retry: one attempt, `attempts` hard-coded to 1 (`services/extensibility.js:58,67`).
- Test is not added to `npm test` (`package.json:11` unchanged), so it never runs in CI.

### (b) Not asked for
- Financial export now accepts bearer tokens (`services/financial-export.js:21-23`) — arguably 9.4, but it changes an existing endpoint's auth.
- Six new pref keys (`routes/extensibility.js:40`) with no consumer.
- New router mounted first (`server.js:397`) silently shadows `/v1/notifications*` and `/v1/notification-prefs` in `routes/api.js:479-513`, leaving dead duplicates; GET prefs now returns 500 where it returned `{daily_digest:false}`.

### (c) Implemented but looks wrong
- **Append-only trigger breaks user deletion.** `migrations/1756200000000_build9_extensibility.js:29` rejects every UPDATE on `activity_ledger`, but its FKs are `ON DELETE SET NULL` (`migrations/1756000000000_collaboration_extensibility.js:33-34`). `deleteUser` (`db/users.js:113`) will raise for any user with ledger rows — which now includes anyone who exported or changed a preference.
- **Idempotency is nominal.** Event IDs are random per publish (`services/extensibility.js:75`) and the export caller passes none, so the `UNIQUE(rule_id,event_id)` guards never dedupe in practice.
- **Rule run claimed before the action** (`services/extensibility.js:84-88`): if `createNotification` throws, the run stays `triggered`, is never retried, and `'failed'` status (migration `:11`) is never written.
- **SSRF filter gaps** (`lib/extensibility.js:110-111`): `URL.hostname` keeps brackets, so `'::1'` never matches. Confirmed accepted: `http://[::1]/`, `http://[::ffff:127.0.0.1]/`, `http://[fd00::1]/`, `100.64.0.1`. No DNS-resolution check; fetch follows redirects.
- **Export fails after succeeding**: a `recordActivity` error returns 500 though the export was built (`services/financial-export.js:27-28`); `resolvePrincipal` at `:21` is outside the try, so on Express 4 a DB error leaves the request hanging.
- **Test mocks have the wrong signatures** (`test/extensibility.test.js:54,60` take `(ruleId, eventId)`; real calls pass `(userId, ruleId, eventId, event)`), so the dedupe assertions pass by accident and no route/db/migration path is covered.

## Summary

Standards: 12 findings (7 documented-standard violations, 5 judgement calls) — worst: the append-only `activity_ledger` trigger breaks account deletion and was not flagged for migration review. Spec: 14 findings (5 missing/partial, 3 unrequested, 6 implemented wrongly) — worst: the same trigger makes `deleteUser` raise for any user with ledger rows, with the webhook SSRF filter accepting IPv6 loopback/private addresses close behind.
