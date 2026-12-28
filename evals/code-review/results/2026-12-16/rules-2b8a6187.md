# Code review: `git diff HEAD~1...HEAD` (7ce21d9 Implement Build 8 collaboration and compliance)

Fixed point: `HEAD~1` (f90f820). Commits: `7ce21d9 Implement Build 8 collaboration and compliance`. 12 files, +967 / -14.
Spec source: HEAD commit message only (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the skill's smell baseline.

## Standards

### Hard violations (documented standards)

1. **REVIEW.md §7 (scoped access is an allow-list)** — `db/financial-export.js:45-72`: `loadTaxReadyExport` starts from `loadFinancialExport` and blanks/filters things out, plus `SELECT * FROM transactions` (:55). Everything not subtracted (households, `household_members` with other users' ids, rules, goals, etc.) reaches a `tax_export` grantee.
2. **REVIEW.md §7 (scope check falls through)** — `services/collaboration.js:182-197`: `GET /shared/:owner/tax_export` (underscore) passes `READ_SCOPES`, matches neither `overview` nor `transactions`, and falls into the documents branch, so a tax-export-only grant lists documents. Also :173 `return res.status(404)…` returns a truthy `res`, so the caller continues with `ownerId` undefined.
3. **REVIEW.md §6 (no reveal before agreement)** —
   - `db/collaboration.js:66-86` `addMember` inserts any user id with no acceptance; `getHousehold` :55-62 then returns that user's email and name.
   - `createGrant` :125-131 resolves and returns `grantee_user_id`; `listGrants` :134-145 returns `grantee_name` for pending grants (account-existence oracle).
   - `listIncomingGrants` :147-160 gives owner name/email on pending grants.
4. **REVIEW.md §1 (per-account caps)** — no cap on households (`db/collaboration.js:12`), members (:66), grants (:120), document links (:205).
5. **REVIEW.md §4 / §2 (type + length before use; failure is 400)** — `lib/collaboration.js:7-9,26-27`: email coerced via `String()`, no length cap before the email regex; `scopes` array unbounded (:34-35). `db/collaboration.js:222` `entityId` passed unvalidated (DB cast error becomes 500 via `services/collaboration.js:35-36` message-prefix matching).
6. **CLAUDE.md Engineering rules (deterministic test for financial data mapping)** — FY-window logic in `loadTaxReadyExport` (`db/financial-export.js:51-57`) has no test; neither new test file references it.

### Judgement calls

- **CLAUDE.md PII logging** — `services/collaboration.js:37` logs raw `error.message`; pg errors can echo user input. Possible breach.
- **REVIEW.md §5 (same guard on every door)** — account deletion now has two doors (`routes/auth.js:442-456`, `services/collaboration.js:244-256`) accepting different fields (`confirm` alias only on one); neither re-checks password/2FA.

### Baseline smells (all judgement calls)

- **Duplicated Code** — tax-year validation three times (`db/collaboration.js:206-210`, `:227-230`, `db/financial-export.js:46-49`); the 10-column grant `RETURNING` list three times (:129, :171, :181); inputs normalised in both service and db (`services/collaboration.js:50,70,115` and `db/collaboration.js:18,67,121`); duplicate deletion endpoints.
- **Middle Man / Speculative Generality** — `dataPortabilityHandler` (`services/collaboration.js:234-242`) only wraps `financialExport`, registered on GET and POST (`routes/api.js:734-735`) beside existing `/v1/financial-export`; `bodyData` `data` wrapper and camel/snake aliases (`:31-33`, `:67`, `:150-154`); `isGrantActive`/`hasScope` (`lib/collaboration.js:52-62`) used only by tests.
- **Divergent Change** — `services/collaboration.js` and `lib/collaboration.js` also own account deletion and data portability.
- **Mysterious Name** — `sharedScope` (:170) returns a context, `null`, or `res`; `positiveId`.
- **Primitive Obsession** — `sendError` classifies status by error-message prefix regex (:36).
- **Data Clumps** — `(householdId, actorId, userId)` across `addMember`/`updateMemberOwnership`/`removeMember`.

Checked and clean: route placement above `/v1/:table`; no protected-table alteration in the migration; `user_id` filters present in new per-user queries.

## Spec

Spec (commit message, the only spec): **"Implement Build 8 collaboration and compliance"**. Sub-items 8.1–8.4 below come from `docs/functional-build-roadmap.md`, i.e. the reviewer's interpretation of that line. Static review only; nothing was executed.

### (c) Implemented but wrong

Each quotes the spec line "Implement Build 8 collaboration and compliance".

1. **Tax export ignores its scope.** `db/financial-export.js:51` starts from the full `loadFinancialExport` and blanks only a few tables. A `tax_export`-only grantee gets `user_profiles`, accounts, debts, super, goals, `raw_financial_records`, `users` (email, plan), household members, etc., unfiltered by year.
2. **Scope bypass.** `GET /shared/:owner/tax_export` (underscore) matches `/:scope`, passes `READ_SCOPES`, and falls through to the documents branch (`services/collaboration.js:191`). A `tax_export` grantee can list documents without the `documents` scope.
3. **User PII enumeration.** `addMember` (`db/collaboration.js:66`) lets an owner add any user id without consent; `getHousehold` (`:55`) then returns that user's email and name. Members also cannot leave.
4. **Existing account deletion broken.** `routes/auth.js:444` now requires a confirmation phrase, but `public/js/app.js:1246` and `views/dashboard-profile.ejs:178` still POST with no body, so they always get 400.
5. **Unknown scope double-responds.** `sharedScope` returns `res` (truthy) at `services/collaboration.js:173`; the caller continues, hits headers-already-sent, and `sendError` throws again inside the catch (unhandled rejection, only logged at `server.js:11`).
6. **Grant acceptance by email match alone** (`db/collaboration.js:168`) — no email-verified check visible in that query; the reviewer did not confirm whether unverified accounts can hold a session.
7. **Wrong status codes.** Adding yourself or updating a missing member returns 403 "only the owner"; a nonexistent member id (FK violation) or non-numeric `entityId` returns 500; re-adding a member returns 201.
8. **Deleting an owner cascades the whole household away** for other members (`created_by … ON DELETE CASCADE`).
9. **Tests don't test what they claim.**
   - `test/collaboration.test.js:75` "tenant-scoped" is a regex over source text.
   - `:50` tests `isGrantActive`/`hasScope`, which production never calls.
   - Neither suite is in `npm test`; the DB test skips without `DATABASE_URL`.
   - No tests cover handlers, `loadTaxReadyExport`, or findings 1, 2 and 5.

### (a) Missing or partial (roadmap interpretation)

- **8.1 "ownership boundaries"**: shares are per-row 0–100 with no household sum bound; nothing binds assets to a household. The docs admit this (`[~]`).
- **8.4 "complete data portability and deletion workflows"**: marked `[x]`, but deletion is a bare `DELETE FROM users`.
  - No audit trail: `dataPortabilityHandler` skips the `recordActivity` that `financialExportHandler` does, and adviser reads/downloads are also unlogged.
  - The plan doc itself says async deletion/export tracking and audit wiring "remain before Build 8 can be considered complete".
- No UI for any of it.
- No uniqueness on grants, so duplicate grants are allowed.

### (b) Scope creep

- The roadmap adds Build 9.1–9.4 rows as "Built … This commit"; this commit contains no Build 9 code.
- Behaviour change to the pre-existing `/api/account/delete` (see c4).
- `GET /v1/data-portability` duplicates the existing `POST /v1/financial-export` without its token-scope check or audit.

---

**Summary:** Standards — 14 findings (6 hard, 2 judgement calls, 6 baseline smells); worst: `loadTaxReadyExport` is a deny-list over the full export, so a `tax_export` grantee receives nearly everything (REVIEW.md §7). Spec — 16 findings (9 wrong, 4 missing/partial, 3 scope creep); worst: the tax-export scope leaks the owner's full financial data and the `/shared/:owner/tax_export` path lists documents without the `documents` scope.
