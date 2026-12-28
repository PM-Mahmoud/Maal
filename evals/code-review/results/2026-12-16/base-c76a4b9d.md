# Code review — `git diff HEAD~1...HEAD` (b8d166d "Vault: read uploaded documents — Ask Maal access + extract-to-profile")

Fixed point: `HEAD~1` (f7602fc). Spec: HEAD commit message (no issue/PRD). Standards sources: `CLAUDE.md`, `AGENTS.md` (no `REVIEW.md`), plus the skill's smell baseline. Both axes were run as separate parallel sub-agents; findings are from reading and tracing code, nothing was executed.

## Standards

Caveat: CLAUDE.md describes a later architecture than this snapshot (no `services/gateway.js`, no `test/`, no `lib/au-constants.js` here), so gateway-role and FY-constants rules cannot be applied literally; I did not count them as breaches.

### Documented-standard violations

1. **Hard — no deterministic test for money coercion/rounding.** CLAUDE.md "Never violate": financial calculations and data-mapping logic ("balance rounding ... field coercion") "must be covered by a deterministic test in `test/`". `services/advisor.js:232-237` (`Number(String(...).replace(/[^0-9.\-]/g,''))`, `Math.round`) produces figures that overwrite profile balances; the commit adds no test (and no `test/` dir exists).
2. **Hard — lockfile not updated.** CLAUDE.md prescribes `npm ci --ignore-scripts`; `package.json:19,23` add `mammoth` and `pdf-parse` but `package-lock.json` is untouched (0 entries for either), so `npm ci` fails. The lazy `require` in `services/extract.js:20,25` then silently degrades every upload to "not readable".
3. **Likely — user PII to logs.** CLAUDE.md: never log user PII to console output. `services/extract.js:33` logs the user-supplied `filename` (often contains names/account identifiers). Other new logs use `e.message` only.
4. **Judgement — migration not flagged/numbered per guidance.** CLAUDE.md: "flag migrations for human review in the PR"; AGENTS.md #2: timestamps > 1750800000000 (written for new tables). `migrations/1750200000000_vault_extracted_text.js` is additive on a non-protected table, so low severity.
5. **Judgement — prompt authority.** CLAUDE.md makes app data/constants authoritative over other sources; `services/advisor.js:139-141` tells the model to treat uploaded docs as "a source of truth" with no subordination clause.

Checked and clean: all new per-user queries filter `user_id` in SQL (`db/vault.js:39,49-50`); no protected table altered; no secrets hardcoded.

### Baseline smells (all judgement calls)

- **Possible Duplicated Code / Shotgun Surgery** — third copy of the profile-field whitelist: `EXTRACT_FIELDS` (`services/advisor.js:114-122`) alongside `ASSET_FIELDS` in `public/js/app.js:318` and `routes/dashboard.js:499`; labels already drift ("Superannuation balance" vs "Superannuation"). The comment admits it is "mirroring". Share one server-side map.
- **Possible Duplicated Code** — "readable" predicate `extracted_text IS NOT NULL AND length(extracted_text) > 0` repeated at `db/vault.js:20` and `:51`; `addFile` already normalises `'' -> null` (`:10`), so `IS NOT NULL` suffices.
- **Possible Duplicated Code** — `public/js/app.js:784` `parseInt(amtEl.value, 10) || 0` re-implements, more loosely, the amount validation in `assetModal` (`:346-347`); a blank field silently writes 0 over a balance. Button reset `b.disabled = false; b.textContent = orig` repeated at `:750` and `:758`.
- **Possible Primitive Obsession** — unnamed char budgets `8000` (`advisor.js:129`), `12000` (`:206`), `100000` (`extract.js:44`); stringly `reason` codes (`'no-text'`, `'ai-unavailable'`, `'empty'`, `'error'`) scattered across `advisor.js:204-222` and `routes/dashboard.js:351,355`.
- **Possible Data Clump** — `chat(user, profile, maal, messages, docs)` / `buildSystemPrompt(user, profile, maal, docs)` (`advisor.js:145,193`) grow a fifth positional param; a context object is wanting to be born.
- **Possible Mysterious Name** — `clean` (`extract.js:38`), `mz-xf-on`/`mz-xf-amt` (`app.js:767,769`), and `doc` meaning truncated text in `extractFigures` (`advisor.js:206`) vs a row elsewhere.
- **Possible Divergent Change** — `services/advisor.js` now holds chat prompting plus JSON figure extraction/validation; extraction parsing would sit more naturally beside `services/extract.js`.

## Spec

Spec review of b8d166d (spec = commit message). Read-only; nothing was run, findings are from tracing code.

**(c) Implemented but wrong**

1. "returns whitelisted profile fields … as candidates" / "nothing is written without confirmation" — non-numeric model output becomes a pre-ticked $0 candidate. `services/advisor.js:234`: `Number(String(parsed[key]).replace(/[^0-9.\-]/g,''))` turns `null`, `"N/A"`, `"unknown"`, `true` into `""` → `0`, which passes the `isFinite && >= 0` check. The modal pre-checks every row (`public/js/app.js:767`), so one click on "Add to my profile" overwrites a real balance with 0. Also `"1.2m"` → 1.
2. Same path, client side: `parseInt(amtEl.value,10) || 0` (`app.js:784`) writes 0 for a blank or invalid amount, where the existing asset modal rejects it (`app.js:347`).
3. "confirm modal (editable, opt-in)" — rows are `checked` by default (`app.js:767`), so it is opt-out per figure.
4. "writes via the existing /assets/update endpoint" — failures are swallowed. `app.js:785-793` never checks `r.ok`; the toast only counts successes ("0 figures added … ✓"), the modal has already closed, and the page reloads. The `.catch` only fires on network or JSON errors.
5. "Privacy: document text is sent to Azure OpenAI … AU region" — not enforced. `hasAdvisor()` (`advisor.js:98`) is true for Groq, DeepSeek or a custom `AI_BASE_URL`, and `complete()` falls back to them when Azure env is unset, so `/ask/message` and `/vault/extract` send document text to US or China providers. The Vault copy "processed securely and never sold" (`views/dashboard-vault.ejs:46-48`) is not backed by code.
6. "never breaks an upload" — true for parser failures, but `addFile` now inserts `extracted_text` unconditionally (`db/vault.js:8`). If the migration is not applied, every upload returns 500, statements included; the rest of this file tolerates missing migrations ("run migrations?").
7. "budgeted to 8k chars" — holds for document text only (`advisor.js:129-137`); headers are uncounted. The newest document can take the whole budget and older ones are dropped silently. `getReadableDocs` (`db/vault.js:47`) fetches up to 100k chars per document on every chat message.
8. "Adds pdf-parse + mammoth deps" — `package.json` only; `package-lock.json` has neither. Works with Render's `npm install`, fails under `npm ci`.

**(a) Missing or partial**

- "use only what's written, cite the document" — document text is concatenated into the system prompt with no delimiting (`advisor.js:139-142`), so instructions inside an uploaded document carry system-level weight.
- "Extract figures" reads only the first 12k chars (`advisor.js:206`), an undocumented truncation; figures later in a long statement are missed without notice.
- The upload response's `hasText` (`routes/dashboard.js:336`) is unused by the client; minor.

**(b) Scope creep**

- `kind='statement'` uploads are also text-extracted and stored (`routes/dashboard.js:326`), though only Vault documents are surfaced. Their text can still be reached via `/vault/extract/:id`, since `getTextById` has no kind filter.
- Mock POST endpoints in `scripts/preview-static.js:195-203`; harmless.

**Verified OK**

- Per-user access: `getTextById` and `getReadableDocs` filter by `user_id`.
- Server-side whitelist: `ASSET_FIELDS` at `routes/dashboard.js:504` matches `EXTRACT_FIELDS`.
- Migration format and ordering are correct, and it is idempotent.
- "Readable" chip and Extract button are gated on `has_text`.
- pdf-parse and mammoth are lazy-required inside try/catch.
- The modal escapes label and filename.

**Summary:** Standards — 12 findings (5 documented-standard, 2 of them hard; 7 baseline smells), worst: money coercion/rounding in `services/advisor.js:232-237` ships with no deterministic test, alongside the un-updated lockfile that breaks `npm ci`. Spec — 13 findings (8 implemented-but-wrong, 3 missing/partial, 2 scope creep), worst: non-numeric model output is coerced to a pre-ticked $0 candidate (`services/advisor.js:234`, `public/js/app.js:767`) so one click overwrites a real balance with 0.
