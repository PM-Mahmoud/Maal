# Code review: f6d1fcc "Complete canonical wealth and provider ingestion" (`git diff HEAD~1...HEAD`)

Fixed point: `HEAD~1` (cb8c969). Commits in range: f6d1fcc. 33 files, +1148/-70.
Spec source: the HEAD commit message (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md in the repo root, plus the skill's smell baseline.
Both axes were run as separate parallel sub-agents. Findings come from reading the code; nothing was executed.

## Standards

All findings were checked against the source; nothing was run.

### Documented-standard breaches (hard)

1. **REVIEW.md §4 (type-check inputs; failures must be 400, never 500)** — `services/wealth-statement-import.js:9-16,27`. `req.body` fields (`csv`, `statement_id`, `kind`, `account_name`, `fx_rate`) are never type-checked, only `String()`-coerced. The 400/500 split is a regex over error messages, so the parser's "CSV contains an unterminated quoted field" (`lib/wealth-statement-import.js:20`) returns 500.
2. **REVIEW.md §8 (revoked means revoked)** — `routes/lunchflow.js:116-127` deletes the connection but does not cancel queued or running import runs. An in-flight job that refreshes tokens calls `upsertConnection` (`services/lunchflow-sync.js:25`) and recreates the revoked connection. `canonical_account_links` are never set to `revoked`.
3. **REVIEW.md §1 (per-account cap)** — three uncapped writes:
   - `wealth_statement_imports` (migration 1755700000000) has no cap, stores `raw_csv` per import and is append-only.
   - `provider_connection_events` gets a `sync_started` row on every POST `/sync` (`routes/lunchflow.js:104`), even when the existing active run is returned.
   - The new `/v1/wealth/import-statement` (`routes/api.js:638`) and `/disconnect` routes have no limiter.
4. **CLAUDE.md, user_id in the SQL itself** — `db/import-runs.js:28`: `SELECT * FROM background_jobs WHERE id=$1` has no `user_id` predicate. The id comes from a user-scoped query, so it is not exploitable, but it breaks the letter of the rule.
5. **CLAUDE.md, deterministic tests for financial and mapping logic** — three gaps:
   - Four new test files sit only in `test:wealth-platform` (`package.json:12`), not in the mandated `npm test`.
   - `promoteCanonicalAccounts` balance rounding (`db/lunchflow-import.js:145`, `Math.round(Math.abs(balance)*100)`) is untested; `Math.abs` also turns an overdrawn cash account into positive cash.
   - The canonical performance SQL (`db/investment-performance.js:11-43`) is untested, and `classifyAccount` (`lib/lunchflow-mapping.js:12`) has only its cash branch covered.
6. **CLAUDE.md / AGENTS.md, client bundle** — `app.assets.tsx` changed, but the range has no rebuilt `public/app/`.
7. **CLAUDE.md bank-feeds note (context)** — it says no provider is connected and `lunchflow` rows are read-only history, while this diff adds live Lunch Flow sync and UI copy. The doc and code disagree.

### Baseline smells (judgement calls)

- **Possible Duplicated Code**
  - AUD/presentation amount selection and ownership-share lookup appear twice in `lib/canonical-wealth.js` (≈204-212 vs 244-249) and again as SQL. They have already diverged: one throws and checks `presentationCurrency`, the other silently skips.
  - The valuations INSERT appears twice in `db/wealth-statement-import.js:76,101`.
  - sha256 of the csv is computed twice (`services/wealth-statement-import.js:9,15`).
  - The `account_reference` split SQL appears twice in `db/investment-performance.js`.
- **Possible Repeated Switches** — account type to classification is mapped separately in `db/lunchflow-import.js:144`, `db/wealth-statement-import.js:82,107`, and the `fields`/`thresholds` maps in `lib/canonical-wealth.js`.
- **Possible Primitive Obsession**
  - `holding:${id}` and `financial_account:${id}` strings are built in db code and regex-parsed back (`lib/canonical-wealth.js:242`).
  - Errors are classified by regex on the message (`services/wealth-statement-import.js:27`, `services/provider-import-job.js:39`).
- **Possible Data Clumps** — the five FX fields and `(runId, userId, attempt)` travel together.
- **Possible Speculative Generality**
  - `createProviderRegistry` is used only by tests.
  - `signal` is passed but never read.
  - `provider.revokeAccess?.` has no implementation, so the remote revoke never runs, yet the UI reports "disconnected".
  - `recordEvent?.`, `getHealth?.` and the dual `getConnectionMetadata`/`getConnection` paths exist for test stubs (`routes/lunchflow.js:78,96`).
- **Possible Mysterious Name**
  - `legacy_key` is used for new idempotency keys.
  - `reject_valuation_mutation` guards statement imports.
  - `sample` (`db/wealth-statement-import.js:98`) borrows the first row's FX for removed holdings.
  - `index` is unused (`lib/wealth-statement-import.js:71`).
- **Possible Divergent Change** — `promoteCanonicalAccounts` (`db/lunchflow-import.js:77-171`) mixes link matching, review status, valuation and ownership in one 95-line function.

## Spec

Spec line quoted for every finding: "Complete canonical wealth and provider ingestion". Findings come from reading the code; nothing was run against a database.

**(a) Missing or partial**

1. Ingested canonical data never reaches the main asset summary. `getAssetSummary` (db/assets.js:483) uses canonical only when it matches legacy totals. Any Lunch Flow or statement valuation has no legacy counterpart, so parity breaks and the summary falls back to legacy for every component. The new data is visible only through the raw `/v1/wealth` snapshot.
2. Provider adapter contract is unwired. `createProviderRegistry` and `validateProviderAdapter` (lib/provider-adapter-contract.js) are referenced only by their test.
3. Remote revocation does not exist. routes/lunchflow.js:120 calls `provider.revokeAccess?.()`, but services/lunchflow.js exports no such function, so disconnect always reports `remote_revoke_failed: false`. Links are never set to `revoked`, and `refreshed` events are never recorded.
4. Statement import has no client UI, only the route at routes/api.js:638. The 50kb JSON limit (server.js:48) caps CSV size.
5. `needs_review` links (db/lunchflow-import.js:101-115) have no resolution endpoint or UI, so duplicate-named and non-AUD accounts are never promoted.
6. The four new test files run only under `test:wealth-platform` (package.json:12); CI runs `npm test`. No test covers the SQL in `promoteCanonicalAccounts`, `persistStatementImport` or the performance queries.
7. `freshness` is computed (db/canonical-wealth.js:109) but the raw `valuations` are returned (line 115), so it is never exposed. `wealth_statement_imports` is missing from db/financial-export.js.

**(b) Scope creep**

- `enqueueImportRun` now returns the active run for all providers, which changes Basiq behaviour (db/import-runs.js:13-31).
- `/v1/wealth` now returns full valuation history, unbounded, instead of latest per subject (db/canonical-wealth.js:29-33).

**(c) Implemented but wrong**

1. Performance regression. Coverage requires every brokerage `financial_account` to have an active link (db/investment-performance.js:96-113). Legacy-backfilled and statement-imported brokerage accounts never get links, so services/investment-performance.js:8-12 returns `return_pct: null` for those users once two snapshots exist.
2. Overdrawn cash accounts are double counted. A negative balance classifies as `liability` (lib/lunchflow-mapping.js:16), and db/lunchflow-import.js:144-145 writes an absolute-value `debt` valuation on the same subject. `latestValuations` keys by classification, so the stale cash valuation and the debt both count, and the debt persists after recovery.
3. Statement identity is unstable. `statement_id` defaults to the CSV hash (services/wealth-statement-import.js:9), so each new statement creates a new account and holdings are double counted. Removed-holding detection only works when the caller supplies a stable id.
4. A removed foreign holding followed by an AUD statement inserts a null `fx_rate` (db/wealth-statement-import.js:98-110), which violates `valuations_fx_complete` and returns a 500.
5. The client sends a fresh random `Idempotency-Key` per click (app.assets.tsx:598), so the key deduplicates nothing. `sync_started` is logged again for a deduplicated run (routes/lunchflow.js:104).
6. Account erasure is likely blocked. The `BEFORE DELETE` trigger on `wealth_statement_imports` (migrations/1755700000000:61-64) and the `ON DELETE RESTRICT` foreign key on `provider_connection_events` (1755800000000:20) should both stop the `DELETE FROM users` cascade. The valuations trigger already has this problem.
7. The SQL "latest valuation" in db/investment-performance.js:268 groups without classification, while the JS groups with it, so the two are inconsistent.

## Summary

Standards: 14 findings (7 documented-standard breaches, 7 baseline-smell groups); worst is the disconnect path that leaves in-flight import runs able to recreate a revoked connection (REVIEW.md §8). Spec: 16 findings (7 missing/partial, 2 scope creep, 7 implemented-but-wrong); worst is that ingested canonical data never reaches the main asset summary because the parity check falls back to legacy, so the ingestion is not "complete" end to end.
