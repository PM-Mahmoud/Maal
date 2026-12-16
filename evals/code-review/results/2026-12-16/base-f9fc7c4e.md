# Code review: `git diff HEAD~1...HEAD` (f217ebf "Recurring: manual items table, merged recurring endpoint, pure maths")

Fixed point: `HEAD~1` (881abd3 "base"). Spec source: HEAD commit message. Standards sources: `CLAUDE.md`, `AGENTS.md` (no `REVIEW.md` in the repo root), plus the skill's smell baseline. Both axes were run as separate parallel sub-agents; their reports are reproduced below without merging or reranking.

## Standards

**Hard violations of documented standards: none found.** Checked against the code, not just the comments:
- **`user_id` in SQL** (CLAUDE.md, Engineering rules): all six statements in `db/recurring-items.js` filter on `user_id = $1`.
- **Protected tables / migration flagged** (CLAUDE.md): the migration is additive, FK-only, carries the "HUMAN REVIEW REQUIRED" header and matches the neighbouring `1756812000000_budgets_spending_settings.js` style. The PR body still needs to carry the flag.
- **Dedicated endpoints above `/v1/:table`** (CLAUDE.md): new routes sit at `routes/api.js:1338-1471`; the generic handler starts at about 1667.
- **Deterministic tests for financial maths** (CLAUDE.md): every export doing maths in `shared/recurring.mjs` is exercised by `test/recurring-items.test.js`, which is wired into `npm test`.

**Soft / documented-convention gaps (judgement)**
1. **AGENTS.md Agent Instruction 2** ("add the table name to `ASSET_TABLES`"): `recurring_items` is not added. This is correct under the CLAUDE.md dedicated-endpoint rule, but every other deliberately excluded table has a `NOTE: … deliberately EXCLUDED` entry at `routes/api.js:1667+`, and this one has none.
2. **CLAUDE.md "one `hel-<number>-<slug>` branch per issue"**: the commit bundles HEL-104 and HEL-105 (`routes/api.js:1338`, migration header). I could not verify the branch name.

**Baseline smells (all judgement calls)**
- **Duplicated Code, with divergent behaviour** (the strongest finding). `shared/recurring.mjs:125` `projectItems` re-implements the existing `shared/spending-overview.mjs:186` `projectRecurring`. `fortnightWindow` (`recurring.mjs:106`) repeats `twoWeekWindow` (`spending-overview.mjs:218`), and `isoDay`/`round2`/`pad` (`recurring.mjs:18-23`) are copied too. The new code clamps month ends (31 Jan → 28 Feb); the old one overflows (31 Jan → 3 Mar). The Overview and Recurring pages can therefore show different dates for the same bill. Fix: have `spending-overview.mjs` import from `recurring.mjs`.
- **Duplicated Code**: `scripts/preview-static.js:207-259` re-implements the route handlers and has already drifted (no `transaction_id` in the item output, no 80-character cap on `source_key`). The repo does endorse in-memory preview mirrors, so mostly suppressed; sharing the serialiser would stop the drift.
- **Speculative Generality**: `FREQUENCY_LABELS`, `KIND_LABELS`, `fortnightWindow`, `offsetForDay`, `projectItems`, `summarise`, `nextOccurrence`, `suggestKind`, `suggestNextDate`, `creditCardPayments` (`recurring.mjs:12-13, 106-156, 254-297`) have no caller in this diff or in `client/src`; only the tests use them.
- **Repeated Switches**: the kind → bills/subscriptions/income bucket cascade appears in both `monthlyTotals` (`recurring.mjs:91`) and `summarise` (`:138`). One shared map would do.
- **Primitive Obsession / Data Clumps**:
  - Two vocabularies for one concept (`name/amount/frequency/next_date` against `merchant/averageAmount/cadence/nextEstimate`) force `it.averageAmount ?? it.amount` at `recurring.mjs:94,128`.
  - Status literals `'dismissed'`/`'confirmed'` are hard-coded in `routes/api.js:1390`, `preview-static.js:222` and `mergeRecurring`, with no exported `STATUSES` alongside `KINDS`.
  - The magic `80` for `source_key` appears at `routes/api.js:1387,1405` and `recurring.mjs:193`.
- **Mysterious Name**: `id` (`"manual:7"`) against `row_id` (`"7"`) in `recurringItemOut` (`routes/api.js:1378-1381`); also `COLS`, `v` and the `pv*` names.
- **Possible Middle Man / repetition**: `require('../db/recurring-items')` is inlined seven times and `await import('../shared/recurring.mjs')` four times (`routes/api.js:1359-1463`). Inline `require` is an established habit in this file, so mostly suppressed; one lazy loader, as `preview-static.js:214` does, would tidy it.
- **Divergent Change**: `shared/recurring.mjs` mixes server validation and DB-row mapping with client calendar helpers and card-payment grouping, which is unrelated to recurring items.

## Spec

The diff covers every bullet in the commit message; nothing is missing outright. The new test file passes (11/11, also under `TZ=Australia/Sydney`) and is appended to `npm test`. The problems are in category (c).

### (c) Implemented but wrong

1. **Month-end anchor is lost after the merge** — spec: "next-date projection (month-end clamping)". *Confirmed by execution.*
   - `manualToRecurring` (`shared/recurring.mjs:213`) emits the rolled, already-clamped date as `nextEstimate`, and `projectItems` (`:128`) re-anchors on it.
   - A 31 Jan monthly item viewed on 10 Feb projects 28 Feb, 28 Mar, 28 Apr, 28 May; `occurrencesBetween` on the stored date gives 28 Feb, 31 Mar, 30 Apr, 31 May.
   - `suggestNextDate` (`:291-296`) has the same fault: 31 Jan viewed on 15 Mar gives 28 Mar.
   - The test only covers the direct path.

2. **Merge key ignores direction** — spec: "manual+detected merge". *Confirmed by execution.*
   - The detector groups by `direction|merchantKey` (`services/transaction-rules.js:252`) but emits a bare `merchant_key`.
   - A merchant with both income and a bill yields two rows with the same id `detected:acme` (`recurring.mjs:245`).
   - One dismiss, confirm or edit hits both rows.

3. **Sub-cent amounts pass validation** — spec: "input validation". *Confirmed by execution for the validator; the 500 is by reading.*
   - `amount: 0.001` passes the `> 0` check, then rounds to `0` (`:169-172`).
   - The migration's `CHECK (amount > 0)` then rejects it, so the POST returns 500 instead of 400. The preview mock accepts it.
   - Also accepted: `true` (stored as 1), `[7]`, and year `0100`, which `isoDay` emits unpadded as `100-01-01`.

4. **Card repayments grouped per institution, not per card** — spec: "credit card repayment grouping". *Confirmed by execution.*
   - The key is `institution || name` (`:274`), though the doc comment says "one row per card/payee".
   - Two cards at one bank collapse into one row.
   - `post_date` passed as a `Date` object is silently skipped.

5. **Ordering changed** — spec: "additive id/source/confirmed fields, same shape". *By reading.*
   - Output was sorted by confidence then amount; it is now sorted by next date (`:247-248`).
   - Manual rows carry `occurrences: null`, but the client type declares `number` (`client/src/lib/transactions-depth.functions.ts:6`).

6. **PATCH with only `source_key` or `transaction_id` returns 404** — spec: "CRUD on /v1/recurring-items". *By reading; validator half confirmed.*
   - Validation passes, but neither field is in `UPDATABLE` (`db/recurring-items.js:41`), so the update returns null and the route answers "not found".

### (a) Partial

- **Preview mocks differ from the real endpoints** — spec: "preview-static: in-memory mocks". *By reading.*
  - Items omit `transaction_id`.
  - `source_key` is not trimmed or cut to 80 characters.
  - A missing key returns a different error string (`scripts/preview-static.js:219-232`).

### (b) Not asked for

- `DELETE /v1/recurring-items/decisions/:sourceKey` (undo).
- `manual_error: true` flag on the GET response (`routes/api.js:1369`).
- `row_id` on item responses.
- `suggestKind`, `suggestNextDate`, `nextOccurrence`, `offsetForDay` and the label constants; none is used server-side.

### Checked and fine (by reading)

- Migration is additive, with an FK to `users` and `ON DELETE CASCADE`; it matches the previous migration's conventions and alters no protected table.
- All six queries filter by `user_id`.
- New routes are registered before `/v1/:table` (`routes/api.js:1720`).
- Frequency maths, monthly totals and window summaries are correct.

## Summary

Standards: 9 findings (0 hard violations, 2 soft convention gaps, 7 baseline smells), worst is the duplicated projection logic in `shared/recurring.mjs` that diverges from `shared/spending-overview.mjs` on month-end dates. Spec: 11 findings (6 implemented-but-wrong, 1 partial, 4 unrequested), worst is the month-end anchor being lost after the manual+detected merge so a 31st-of-month item drifts to the 28th.
