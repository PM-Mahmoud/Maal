# Code review: f8d9505 "Detect transaction relationships" (fixed point HEAD~1)

Diff: `git diff HEAD~1...HEAD` in /private/tmp/claude-501/s/470877576765/scratchpad/cr/rules-176bc397
Commits: f8d9505 "Detect transaction relationships" (on top of 6b97c00 "base")
Spec source: HEAD commit message (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the smell baseline.

## Standards

### Documented-standard breaches

1. **db/transactions.js:151 — per-user join not user-scoped (hard).** CLAUDE.md Engineering rules: every query against a per-user table "must filter by `user_id`... in the SQL itself". The new `LEFT JOIN transaction_provider_details pd ON pd.transaction_id = t.id` omits `AND pd.user_id = t.user_id`. The table has a `user_id` column, and the existing pattern in db/reconciliation.js:14 is `t.id = d.transaction_id AND t.user_id = d.user_id`. An insert trigger enforces ownership, so this is defence-in-depth rather than a demonstrated leak, but the rule calls it an IDOR, not style.

2. **services/transaction-relationships.js:12 — unbounded quadratic scan (REVIEW.md rule 2, "Nested loops ... over a user-sized list are quadratic").** The `for j … for i` pair loop has no cap of its own. The only bound is the caller's `limit 500` in routes/api.js. The `gap > 90` break sits after the `used` `continue`, and `relationshipMerchant()` (regex plus normalise) is recomputed twice per pair. Many same-period rows give about 125k pair evaluations per GET. Borderline: bounded today, but not in the function.

3. **Test coverage (CLAUDE.md: mapping logic needs a deterministic test) — partially met.** test/transaction-relationships.test.js covers the four types and the tolerance miss. It leaves untested the 3/14/90-day windows, the 0.8 vs 0.95 confidence branch, `indexRelationships`, and the route's annotation merge. Judgement call.

4. **client/…/app.transactions.tsx — no `public/app/` rebuild.** AGENTS.md Agent Instructions #1 says built assets must be committed. CLAUDE.md allows a separate commit, but none follows HEAD. Flag it, not hard.

5. **docs/functional-build-roadmap.md** marks Build 4.1 `[~]` and adds a 4.1 evidence row. That is unrelated to this change (CLAUDE.md: one branch per issue). Minor.

### Baseline smells (all judgement calls)

- **Speculative Generality** — `options.amountTolerance` is never passed. `days_apart`, `amount` and `relationship_confidence` have no consumer; the client reads only `relationship_type`.
- **Primitive Obsession / Repeated Switches** — the type strings `'card_repayment'|'internal_transfer'|'reversal'|'refund'` are bare literals inside an if-cascade, with the windows (3/14/90) and confidences as magic numbers. `/\b(reversal|reversed|void)\b/` appears twice (lines 5 and 29). A single table of `{type, pattern, maxGap}` would remove both.
- **Duplicated Code** — `Number(earlier.amount)` / `Number(later.amount)` are coerced about seven times. `differentAccounts` and `sameAccount` repeat the same both-present guard.
- **Mysterious Name** — `x` in `indexRelationships`, `pd`, `text` (two descriptions concatenated), `used`.
- **Possible Divergent Change** — the `/v1/transactions` handler in routes/api.js now layers relationship annotation onto the categorisation fallback (the `annotated` threading). Sibling logic is described as pure in services, with the route only wiring.
- **Style inconsistency (no documented rule)** — the new service packs several statements per line (`for … for …` on one line, a one-line `indexRelationships`) and has no header comment. The neighbouring services/transaction-rules.js is commented and one statement per line.

No breaches found for: altering protected tables (computed on read), PII logging, hardcoded keys, endpoint ordering, Australian English.

## Spec

Spec (the whole commit message): "Detect transaction relationships". The roadmap line the diff ticks off narrows that to "Detect internal transfers, card repayments, refunds, and reversals."

The four types are detected and shown end to end: `GET /v1/transactions` returns `relationship_type`, and the client renders a label. The new test passes; the Spec reviewer ran it and probed the detector with extra inputs.

### (a) Missing or partial — "Detect transaction relationships"

- **Detection is display-only.** Nothing is persisted, and no other consumer uses it (spending totals, categorisation, rules apply at `routes/api.js:1270`). A transfer still gets auto-categorised like ordinary spend.
- **Only the newest 500 rows are scanned.** A pair that straddles the 500-row cut-off is never matched, although refunds are allowed up to 90 days apart.
- **Transactions without provider details get nothing.** Every type needs `account_reference` on both legs, so manual or CSV transactions, and anything ingested before `transaction_provider_details` existed, are never matched. Two unreferenced "TRANSFER" legs returned `[]`.
- **`relationship_confidence` is returned but never shown**, and the paired transaction's id is not exposed.

### (b) Scope creep

- `docs/functional-build-roadmap.md` marks Build 4.1 (account reconciliation) as in progress and adds a 4.1 evidence row. That is unrelated to "Detect transaction relationships".
- The same file rewrites the 3.2 commit hash, which is minor bookkeeping.

### (c) Implemented but looks wrong — "Detect transaction relationships"

All in `services/transaction-relationships.js`.

- **False internal transfers.** The keyword regex runs on the two descriptions concatenated, so one leg matching is enough. "OSKO PAYMENT TO LANDLORD" -500 on account a and "SALARY" +500 on account b a day later came back as `internal_transfer` at 0.95 confidence.
- **False refunds.** Any equal-and-opposite pair on the same account with the same merchant within 90 days is a refund, with no refund keyword needed. The merchant key is only the first two words of three or more letters, so the match is loose.
- **Reversals of credits are missed.** "PAY" +100 followed by "PAY REVERSAL" -100 returned `[]`. A debit reversal with a slightly different description falls through to `refund`.
- **Card repayments depend on description wording.** A repayment whose descriptions lack the four listed phrases but contain "transfer" or "payid" is labelled `internal_transfer`.
- **Matching is greedy.** Each row pairs with the nearest earlier equal amount and is then locked, so repeated identical amounts can mis-pair.
- **The test covers happy paths only.** There is no route or DB test, and the roadmap's "client typecheck" evidence is weak because the rows are typed `any[]`.

## Summary

Standards: 11 findings (5 documented-standard, 6 baseline smells); worst is the `transaction_provider_details` join in db/transactions.js:151 that is not scoped by `user_id`. Spec: 12 findings (4 missing/partial, 2 scope creep, 6 wrong); worst is the false `internal_transfer` at 0.95 confidence when only one leg's description matches the keyword regex.
