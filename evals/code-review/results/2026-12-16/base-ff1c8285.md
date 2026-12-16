# Code review: e97f772 "Security: fix 6 vulnerabilities from second sweep"

Fixed point: `HEAD~1` (38b12a2 "base"). Diff: `git diff HEAD~1...HEAD` (6 files, +105/-63). Spec source: HEAD commit message. Standards sources: `CLAUDE.md`, `AGENTS.md` (no `REVIEW.md` in the repo), plus the skill's smell baseline.

## Standards

**Documented-standard violations (CLAUDE.md / AGENTS.md)**

None hard. I checked the "Never violate" list against each hunk:
- **Per-user SQL scoping:** `updateRecommendationStatus(req.params.id, status, req.session.userId)` still filters `WHERE id = $1 AND user_id = $3` in `db/recommendations.js`, so the rule is met.
- **Protected tables:** the diff has no schema change. The `UPDATE users SET provider_id…` in `routes/auth.js` was already there and only moved.
- **PII and secrets in logs:** no new logging of email, balances or tokens.
- **Deterministic tests:** the rule covers financial and bank-feed maths only, so it does not bind here. Note that the commit adds no tests for any of the six fixes.

Soft or process points:
- **Australian English** (CLAUDE.md "Use Australian English"): no new user-facing copy breaks it.
- **Branch and PR conventions** (`hel-<n>` branch, `Fixes HEL-<n>`): the commit message has no issue reference; I can't judge the branch or PR from the diff.

**Baseline smells (judgement calls)**

1. **Possible Mysterious Name, likely a defect — `public/js/app.js`**
   `esc(s.url)`, `esc(s.title || s.url)`, `esc(s.source)`. The file's HTML escaper is `escapeHtml` (line 36). The only `esc` is a keydown handler local to the trend modal (line 295), which is out of scope at line 793. This looks like a ReferenceError whenever sources render; pass to the Spec/correctness axis.

2. **Duplicated Code — session regeneration, 4 sites**
   The shape `req.session.regenerate(regenErr => { …set userId/email/name/provider/emailVerified…; req.session.save(…) })` recurs in `routes/auth.js` (login, verify-email), `routes/oauth.js`, and as a promise variant in `routes/api.js`. One `establishSession(req, user, provider)` helper would do. The copies have already drifted: `api.js` sets `userEmail`, the others set `email`.

3. **Duplicated Code / Shotgun Surgery — login logic in `routes/api.js` vs `routes/auth.js`**
   `api.js` re-implements lockout and 2FA partially:
   - it calls `incrementFailedAttempts` but never `lockUser` at `MAX_ATTEMPTS`;
   - its 2FA branch sets `pendingEmail` without `generateOtp`/`setOtp`/`sendOtpEmail`;
   - it skips the `email_verified` check.

   The shared shape wants one module.

4. **Mysterious Name — `routes/api.js`**
   `findUserByEmail: _findUserByEmail, … recordLogin: _recordLogin`. The underscore aliases only dodge the inline `require` at line 64. The mid-file `require` block also sits apart from the existing `require('../db/users')` at line 4.

5. **Speculative Generality / dead code — `routes/admin.js`**
   `const { authLimiter } = require('../lib/rate-limiters');` is imported and never applied to `/admin/login`. `safeEqual` is also declared between the `require` lines.

6. **Primitive Obsession (mild) — `routes/dashboard.js`**
   `ALLOWED_MIME` and `VALID_STATUSES` are rebuilt inside each request handler. Hoist them to module scope, or put them next to `vaultDb` and `db/recommendations.js`, which own those concepts.

7. **Divergent Change (mild)**
   One commit touches six unrelated concerns across six files. That is acceptable for a security sweep but makes it hard to revert one fix.

8. **Behavioural drift inside a refactor hunk — `routes/auth.js`**
   The Google-link `pool.query` went from awaited to a fire-and-forget `.then/.catch`, so the session save and redirect can now race the link write.

## Spec

### (c) Implemented but wrong

1. **"Research sources: HTML-escape titles/URLs" breaks the research page.** `public/js/app.js:793-796` calls `esc()`, but no such helper is in scope. The only `esc` is a keydown handler nested in the trend modal (`app.js:295`); the HTML helper is `escapeHtml` (`app.js:36`). The file is `'use strict'`, so any report with at least one source throws a ReferenceError inside `showReport` before `reportEl.style.display = ''` (`app.js:799`), and the report never appears.

2. **"/api/auth/login: … 2FA gate" dead-ends 2FA users.** `routes/api.js:41-45` sets `pendingEmail` and returns `{ok:true, requires2fa:true}` but never generates or sends an OTP, unlike `routes/auth.js:121-126`. `/resend-otp` only sends to unverified users (`auth.js:284`), so no code can be obtained. Nothing in `client/src` handles `requires2fa`; `client/src/integrations/api.ts:53` is the only caller.

3. **"/api/auth/login: … lockout check + … attempt tracking" never locks.** `routes/api.js:35-37` increments failed attempts but never calls `lockUser` at the threshold, unlike `auth.js:100-103`. The lockout check at `api.js:31` only fires if the form login locked the account, so brute force via the API is bounded only by the 10/min IP limiter.

4. **"Session fixation: session.regenerate() … on all login paths", form login.** `routes/auth.js:134-168`: the Google-link `UPDATE` is now fire-and-forget (previously awaited), so the redirect can race the link. Anything thrown inside the `regenerate` callback is outside Express's error handling.

### (a) Missing or partial

5. **"Admin: … authLimiter on login" is not implemented.** `authLimiter` is imported at `routes/admin.js:6` but never applied. `router.post('/admin/login', (req, res) => …)` at `admin.js:56` has no limiter, and neither does the Basic-auth branch in `requireAdmin` (`admin.js:35-40`).

6. **"session.regenerate() … on all login paths" misses two paths.**
   - `/api/auth/signup` (`routes/api.js:69`) writes `userId` with no regenerate and no limiter.
   - Admin login (`admin.js:39`, `admin.js:59`) sets `isAdmin` with no regenerate.

   Neither is in the spec's parenthetical list, but both establish authenticated state.

7. **"/api/auth/login" still skips the `email_verified` check** that the form login enforces (`auth.js:109-116`). The spec does not list it, but it leaves the API path weaker than the form path. Also, a non-string `email` makes `.toLowerCase()` throw and returns 500 instead of 400 (`api.js:29`).

8. **"Vault upload: MIME allowlist" is label-only.** `routes/dashboard.js:397-403` only rewrites the stored `mime`; nothing is rejected, and `extractText` still receives the client-supplied mimetype (`dashboard.js:395`). This matches the spec's "octet-stream fallback" wording, and download already forces octet-stream/attachment (`dashboard.js:462`), so the security gain is close to nil.

### (b) Scope creep (minor)

- `rel="noopener noreferrer"` and escaping of `s.source` (`app.js:795-796`) — harmless.
- `'pending'` is accepted as a recommendation status (`dashboard.js:775`), which the prior comment did not list (`'accepted' | 'dismissed'`).
- `/api/auth/login` returns a distinct 423 for locked accounts (`api.js:32`), which reveals that the account exists.
- `regenerate` drops `isAdmin` and `pendingGoogleLink` from the old session; only the form login carries the pending link over.

### Looks correct

- Recommendation status allowlist (`dashboard.js:774-776`).
- `safeEqual` with `timingSafeEqual` (`admin.js:8-14`), though the early length return leaks the password length.
- `regenerate` then `save` ordering in OTP verify, the Google callback and `/api/auth/login`.

Nothing was executed; all findings are from reading the code.

## Summary

Standards: 0 hard violations, 8 judgement-call smells; worst is the undefined `esc()` in `public/js/app.js` (wrong name for `escapeHtml`). Spec: 8 findings (4 implemented-but-wrong, 4 missing/partial) plus 4 minor scope-creep notes; worst is the `esc()` ReferenceError that stops research reports with sources from rendering, closely followed by the admin `authLimiter` being imported but never applied.
