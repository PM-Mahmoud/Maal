# Code review: `git diff HEAD~1...HEAD` (4b2d931 "Vault: read uploaded documents — Ask Maal access + extract-to-profile")

Fixed point: `HEAD~1` (3318ef8). Spec source: the HEAD commit message (no issue or PRD). Standards sources: `CLAUDE.md`, `AGENTS.md`, `REVIEW.md` in the repo root, plus the skill's smell baseline.

## Standards

Per-user `user_id` filtering (CLAUDE.md IDOR rule) is met in both new queries. No protected table is altered.

### Hard violations (documented standards)

1. **`services/extract.js` `clean()`: REVIEW.md §2.** `.replace(/[ \t]+\n/g, '\n')` is the exact pattern the rule names, and it runs over user text (up to 10 MB) before `.slice(0, 100000)`. The rule says "Cap the input length first". `pdfParse(buffer)` is also uncapped (no page limit).
2. **`routes/dashboard.js` `POST /vault/extract/:id`: REVIEW.md §1.** Each call triggers an LLM completion with no per-account cap or limiter. The changed `/vault/upload` likewise has no per-account cap and now stores up to 100k extra chars per file.
3. **`db/vault.js` `getReadableDocs` and `/ask/message`: REVIEW.md §2.** No `LIMIT`: every chat message loads all of a user's extracted text (100 KB times an unbounded file count) to use 8,000 chars.
4. **`public/js/app.js` `extractApplyModal`: REVIEW.md §3.** `Promise.all` fires parallel POSTs to `/assets/update`, which does read, merge, then whole-profile upsert (`routes/dashboard.js:508-510`). Concurrent saves can overwrite each other, yet the toast reports all as added.
5. **`services/advisor.js` `extractFigures`: CLAUDE.md, "Financial calculations and … data-mapping logic … must be covered by a deterministic test in `test/`".** The amount coercion (`replace(/[^0-9.\-]/g,'')`, `Math.round`) feeds profile money fields with no test; no `test/` directory exists. For example, "1.2m" becomes 1.
6. **`package.json`: CLAUDE.md `npm ci --ignore-scripts`.** `mammoth` and `pdf-parse` were added but `package-lock.json` is not in the diff and has neither entry, so `npm ci` fails.
7. **Migration `1750200000000`: AGENTS.md Agent Instructions #2 ("timestamp > 1750800000000").** A literal breach, though the rule is worded for new tables, and it still sorts after the latest existing migration. CLAUDE.md also wants migrations flagged for human review in the PR.

### Judgement calls (documented)

- **REVIEW.md §4:** `req.params.id` is unvalidated; a non-numeric id hits the BIGINT column and returns 500, not 400. This matches the existing `/vault/file/:id` pattern.
- **CLAUDE.md PII logging:** `console.error('extractText failed for', filename, …)` logs a user-supplied filename.
- **CLAUDE.md architecture notes** (gateway by role, `extractFigures` on the `cheap` role, retrieved content subordinate to guardrails): `extractFigures` calls `complete()` directly, and document text is appended to the system prompt as "a source of truth". `services/gateway.js` does not exist in this snapshot, so the gateway part cannot be met here.

### Baseline smells (all judgement calls)

- **Possible Duplicated Code / Shotgun Surgery:** `EXTRACT_FIELDS` is "mirroring the asset/liability whitelist in public/js/app.js (ASSET_FIELDS)" and is a third copy alongside `routes/dashboard.js:499`. The labels have already drifted ("Superannuation balance" vs "Superannuation").
- **Possible Duplicated Code:** `extracted_text IS NOT NULL AND length(extracted_text) > 0` appears twice in `db/vault.js`; `b.disabled = false; b.textContent = orig` appears three times.
- **Possible Data Clump:** `chat(user, profile, maal, messages, docs)` and `buildSystemPrompt(user, profile, maal, docs)` keep growing the same positional group.
- **Possible Divergent Change:** `services/advisor.js` now holds chat prompting plus document-figure parsing and the profile whitelist.
- **Possible Mysterious Name:** `mz-xf-on`, `mz-xf-amt`, `j`, `b`.
- **Possible Speculative Generality:** the `reason` codes (`empty`, `error`, `no-text`) are returned but never read by the client, so an AI error shows as "No figures found".

## Spec

Spec review of 4b2d931 (read-only; nothing executed beyond git/grep).

**(a) Missing / partial**

1. "Adds pdf-parse + mammoth deps." — `package.json` only; `package-lock.json` is untouched and contains neither package. Render's `npm install` will cope, but the repo's own `CLAUDE.md:29` setup (`npm ci`) will fail on the mismatch.
2. "Privacy: document text is sent to Azure OpenAI" — not enforced. `advisor.complete()` (`services/advisor.js:243`) falls back to Groq / DeepSeek / any `AI_BASE_URL` when Azure env is unset, so Vault text goes to whichever provider is configured. No AU-region guard.
3. "honest note that text-based files are processed by AI" — partial. The copy (`views/dashboard-vault.ejs:45`) keeps "read and understood", says "processed securely and never sold" (nothing in code backs this), and doesn't say text leaves to a third party. "Word" means .docx only; TXT is read but unlisted.
4. "budgeted to 8k chars" — holds, but newest-first with no per-doc cap: one 8k+ doc silently crowds out all others, and the model isn't told about truncation. `extractFigures` separately reads only the first 12k chars (unspecified).

**(c) Implemented but wrong**

5. "nothing is written without confirmation" / "confirm modal (editable, opt-in)" — `extractFigures` (`services/advisor.js:234`): `Number(String(v).replace(/[^0-9.\-]/g,''))` turns `null`, `"N/A"`, `"unknown"` into `0`, which passes the checks and appears as a pre-ticked candidate; confirming overwrites a real balance with 0. Also `"1e5"` → 15, `"38.2k"` → 38. All rows default to checked, so it is opt-out rather than opt-in.
6. Same claim, apply step (`public/js/app.js:781-794`): `parseInt(value)||0` writes 0 for a blanked field with no validation. Writes are fired in parallel via `Promise.all` against `/assets/update`, which does read-merge-upsert of the whole profile (`routes/dashboard.js:508-510`), so concurrent saves can clobber each other. This needs confirming against `upsertProfile`.
7. Success reporting: the modal closes immediately; server rejections (400/500 JSON) are only counted out, so the toast can read "0 figures added to your profile ✓" and reload. Failures are never named; `.catch` covers network errors only.
8. "Verified: ... browser preview of the extract flow (... apply)" — the preview uses mocks added in `scripts/preview-static.js` that always return ok, so items 5-7 could not have been exercised. PDF/DOCX parsing is admitted untested.

**(b) Scope creep**

9. `kind='statement'` uploads also get text extracted and stored (`routes/dashboard.js:323`), though nothing reads it (`getReadableDocs` filters `kind='vault'`) and the transactions list has no chip.
10. `hasText` is added to the upload response but unused; JSON/XML mime types are extracted though not in the spec.

**Checked OK**

- The whitelist matches `ASSET_FIELDS` in `app.js` and the server (7 keys; only the labels differ).
- "a bad file or missing dep never breaks an upload" holds (lazy require plus double try/catch; NULs stripped).
- The chat prompt carries the only-what's-written / name-the-document / never-invent wording.
- Chip and Extract button are gated on `has_text`; fresh uploads reload the page, so gating applies.
- Modal HTML: filename and label are escaped; `field` and `amount` are server-whitelisted or numeric.
- `/vault/extract/:id` is user-scoped.

## Summary

Standards: 7 hard violations, 3 documented judgement calls, 6 baseline smells — worst is the parallel read-merge-upsert writes to `/assets/update` from the confirm modal (REVIEW.md §3), with the uncapped regex over user text (REVIEW.md §2) close behind. Spec: 4 missing/partial, 4 implemented-but-wrong, 2 scope creep — worst is `extractFigures` coercing `null`/"N/A" to a pre-ticked `0` that overwrites a real balance on confirm, against "nothing is written without confirmation".
