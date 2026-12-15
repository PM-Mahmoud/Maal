# Code review: `git diff HEAD~1...HEAD` (1d49279 Recurring: manual items table, merged recurring endpoint, pure maths)

Fixed point: `HEAD~1` (84ef3fb). Spec source: HEAD commit message. Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the skill's smell baseline.

## Standards

### Hard violations (documented standards)

1. **No per-account cap on `recurring_items`** (REVIEW.md §1: "A new table or endpoint with no cap is a finding").
   - `routes/api.js:1427` (POST items) and `:1385` (POST decisions, any `source_key` makes a row); inserts at `db/recurring-items.js:23-38, 68-79`; table at `migrations/1757210000000_recurring_items.js:23`.
   - Failure: one account scripts unlimited rows, and every `GET /v1/transactions/recurring` loads and merges them all (`listRecurringItems` has no LIMIT, `db/recurring-items.js:11`).

2. **Unbounded work per request** (REVIEW.md §2: date-stepping loops, repeated scans over a user-sized list).
   - `shared/recurring.mjs:71-78` `rollForward` steps one period at a time to a user-supplied `next_date`. It has a 5000-step guard, but `next_date` has no range check (`:187-191`).
   - `mergeRecurring` calls it inside the sort comparator (`:249-250`), so cost is roughly N log N × 5000 steps.
   - Failure: many rows of `next_date: "1000-01-01"`, weekly, exhaust the guard on every comparison and block the event loop. The guard exhausting also returns a past date as `nextEstimate`.
   - Fix: direct arithmetic, or compute the sort key once per item, plus a date range.

3. **Input type and length not checked before use** (REVIEW.md §4, §2 "cap length before…").
   - `shared/recurring.mjs:167`: `String(b.name ?? "").trim().replace(/\s+/g," ")` runs before the length cap, and coerces rather than checks, so `name: {}` is stored as "[object Object]".
   - `routes/api.js:1387`: `String(source_key||'').trim().slice(0,80)` trims before capping; arrays and objects are coerced.
   - `shared/recurring.mjs:192-194`: same for `category_group`, `source_key`, `transaction_id`. `amount: true` passes as 1 (`:173-175`).
   - No 500 results, and the body is capped at 50kb (`server.js:37`), so severity is low; it is still a breach of the rule as written.

### Compliant (checked)
- Every query filters `user_id` in SQL (CLAUDE.md IDOR rule).
- Protected tables are not altered; the migration is flagged for human review in its header. The PR-body flag could not be checked.
- Routes are registered above `/v1/:table` (generic handler at ~1667+).
- Maths has deterministic tests with a fixed `today`.
- Omitting the table from `ASSET_TABLES` (AGENTS.md step 2) matches the documented `transaction_rules` exception (`routes/api.js:1685`).

### Judgement calls (baseline smells)
- **Possible Speculative Generality**: `shared/recurring.mjs` exports `fortnightWindow`, `offsetForDay`, `projectItems`, `summarise`, `nextOccurrence`, `suggestKind`, `suggestNextDate`, `creditCardPayments` and `*_LABELS` (`:12-13, 106-160, 254-297`). Nothing in this diff uses them; no client code imports the module.
- **Possible Duplicated Code**: `scripts/preview-static.js:207-258` re-implements all six handlers and the upsert semantics, and has already drifted (no trim or 80-char cap on `source_key`, no `transaction_id` in output).
- **Possible Duplicated Code**: `require('../db/recurring-items')` is inlined six times and `await import('../shared/recurring.mjs')` four times (`routes/api.js:1359-1463`).
- **Possible Repeated Switches**: the kind → bills/subscriptions/income cascade appears in `monthlyTotals` (`:93-97`) and `summarise` (`:141`).
- **Possible Primitive Obsession / Data Clumps**: string-tagged ids `manual:${id}` / `detected:${key}` alongside a separate `row_id` (`recurring.mjs:204, 247`; `api.js:1380`); `it.averageAmount ?? it.amount` in two places (`:94, 128`) suggests two item shapes travelling as one.
- **Possible Divergent Change**: one table and status column holds both manual items and dismiss/confirm decisions, needing two cross-column CHECKs (migration `:37-38`) and NULL-ing in `setDetectedDecision`.
- **Possible Mysterious Name**: `COLS`, `UPDATABLE`, `pv*`, `v`.

## Spec

Spec = HEAD commit message.

`node test/recurring-items.test.js` passes 11/11 (also under `TZ=America/Los_Angeles`). Month-end clamping, leap-year yearly steps and frequency maths check out by hand and by probe. Migration is additive, FK to `users` only; all six queries in `db/recurring-items.js` filter by `user_id`; test is in `npm test`; routes sit before `/v1/:table` (routes/api.js:1720).

### (c) Implemented but wrong

1. **"input validation"**: `shared/recurring.mjs:172-176` accepts `amount: 0.004` (passes `> 0`, then rounds to 0). The migration's `CHECK (amount > 0)` (migrations/1757210000000_recurring_items.js:27) then rejects it, so POST returns 500, not 400. Verified by running the validator. It also accepts `amount: true` (→ 1) and `[5]` (→ 5).
2. **"manual+detected merge" / "dismiss/confirm"**: decisions key on `merchant_key` alone, but the detector groups by `direction|merchantKey` (services/transaction-rules.js:251) and emits `merchant_key` without direction (:285). A merchant with both a recurring debit and credit yields two rows with the same key, so dismissing one hides both (recurring.mjs:243) and both get the same `id` (:244). Verified by reading, not reproduced.
3. **"same shape"**: manual rows return `occurrences: null`, `lastDate: null` (recurring.mjs:211-212). The existing consumer `client/src/routes/_authenticated/app.transactions.tsx:457` renders `{s.occurrences} occurrences`, so manual rows would show "null occurrences". Verified by reading, not rendered.
4. **"same shape"**: array order changes from confidence-desc (transaction-rules.js:291) to next-date (recurring.mjs:247-248). Not mentioned in the spec.
5. **"credit card repayment grouping"**: the doc says "one row per card/payee" but the key is `institution || name` (recurring.mjs:276). Two different cards paid from the same institution collapse into one row with `count: 2` (verified by probe).
6. **"CRUD on /v1/recurring-items"**: PATCH with only `source_key` or `transaction_id` passes validation (recurring.mjs:192-194), but `UPDATABLE` excludes both (db/recurring-items.js:40), so the route returns 404 "not found" (routes/api.js:1448).

### (a) Missing / partial

- **"additive id/source/confirmed fields"**: manual rows have no `confirmed` field (recurring.mjs:199-216); only detected rows get it.
- **"preview-static: in-memory mocks"**: mock item responses omit `transaction_id`, which the real `recurringItemOut` returns (scripts/preview-static.js:233, 242 vs routes/api.js:1381).
- No tests cover routes or `db/recurring-items.js`; the spec only claims the shared module is tested.

### (b) Not asked for

- `manual_error: true` top-level response key and the swallowed DB failure (routes/api.js:1361-1370).
- `DELETE /v1/recurring-items/decisions/:sourceKey` undo endpoint (routes/api.js:1401); spec lists only "dismiss/confirm".
- POST with `source_key` upserts over a detected row or decision, an "edit detected" feature (db/recurring-items.js:28-35).
- Extra exports beyond the listed maths: `suggestKind`, `suggestNextDate`, `fortnightWindow`, `offsetForDay`, `nextOccurrence`, label maps (recurring.mjs:12-13, 104-117, 148, 252, 290).
- Preview detected rows gain `merchant_key` (scripts/preview-static.js:269); needed for the mocks, harmless.

## Summary

Standards: 3 hard violations + 7 judgement-call smells, worst is the uncapped `recurring_items` table combined with the per-comparison `rollForward` loop on an unranged `next_date` (event-loop blocking). Spec: 6 wrong + 3 missing/partial + 5 unrequested, worst is `amount: 0.004` passing validation and hitting the DB CHECK as a 500 (with dismiss-by-`merchant_key` hiding both directions of a merchant a close second).
