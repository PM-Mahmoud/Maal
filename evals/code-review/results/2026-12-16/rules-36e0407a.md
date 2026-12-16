# Code review: bc6f47a (HEAD~1...HEAD)

Repo: `/private/tmp/claude-501/s/470877576765/scratchpad/cr/rules-36e0407a`
Commits: bc6f47a Auth v2: sign in, reset password and log out flows (Figma S5-F)
Spec source: HEAD commit message (no issue or PRD). Standards sources: CLAUDE.md, AGENTS.md, REVIEW.md, plus the skill's smell baseline.

## Standards

Standards review of bc6f47a (HEAD~1...HEAD). All 28 files read; nothing run. Line numbers are HEAD file lines.

### (a) Documented-standard breaches

**Hard**

1. **REVIEW.md §8 "Revoked means revoked"** — `db/sessions.js:14` (called from `routes/reset.js:73`) and `routes/auth.js:539` revoke by deleting `session` rows. The store in `db/auth.js` is stock connect-pg-simple, whose save is an upsert. A request already in flight on a revoked session that mutates `req.session` re-inserts the row, so "signed you out on your other devices" does not hold.

2. **REVIEW.md §5 "same guard on every door"** — `routes/auth.js:414-420`. `/resend-otp` now serves sign-in codes for verified accounts and calls `resetOtpAttempts`, which zeroes `otp_attempts` and clears `otp_locked_until`. Anyone who starts `/login/email-code` for a victim can guess, resend, and repeat; the per-account OTP lockout is gone and only the per-IP limiter remains. The email comparison at 416 is lower-case only, not alias-folded.

3. **REVIEW.md §5** — `routes/reset.js:81`. `GET /reset-password` checks the token with no limiter; the POST at :82 has `authLimiter`. Low practical risk (256-bit token).

4. **REVIEW.md §1 per-account cap** — `routes/auth.js:481-508`. Reset token and email issuance is capped only per IP. Each request overwrites the previous token (killing a link the owner was just sent) and sends another email.

5. **REVIEW.md §4 type-check inputs** — `routes/auth.js:97`. `LOGIN_ERRORS[req.query.error]` is unchecked; `?error=constructor` renders a function's source in the alert. No 500.

**Judgement**

- **CLAUDE.md "Design system"** (10px corners on every control, `#192C26` primary buttons, check dark mode) — `public/css/v2.css:183,216` use 8px; the email button at `routes/auth.js:471` is `#020109` with 8px; `views/partials/v2-head.ejs` forces `color-scheme: light`. This copies the older v2 look. DESIGN.md is absent from this checkout, so the token mapping could not be checked.
- **AGENTS.md Agent Instructions #1 / CLAUDE.md bundle rule** — `AppShell.tsx` and `Logout.tsx` change, but no `public/app/` rebuild is in range (none is tracked here). Confirm the separate bundle commit exists.

**Checked and clean:** disclaimer on every changed page and the email, single-statement token redemption (§3), no schema change to `users`/`session`, no secrets or PII logged, new tests added to `npm test`.

### (b) Baseline smells (all judgement calls)

- **Speculative Generality**
  - `views/auth-layout.ejs:2`: "Not used by any route today".
  - `views/auth-verify-otp.ejs:5`: overrides for "A future authenticator-app (TOTP) step".
  - `Logout.tsx:33`: `onBeforeLogout` has no caller.
  - `routes/reset.js:36,58,62`: `step: 'create'` is never read by the view.
- **Duplicated Code**
  - Logout: `routes/auth.js:537-545` against `routes/api.js:93` (`'connect.sid'` twice, differing `clearCookie` options).
  - Password rules: `check`/`strength` in `public/js/v2-auth.js` against the inline copy still in `views/auth-signup.ejs:140-166`.
  - `scripts/render-test.js:72` repeats the loop at :49.
  - `EMAIL_RE` and the eye SVG are repeated across views.
  - `"/login?signed_out=1"` sits in both `Logout.tsx:12` and `auth.js`.
- **Mysterious Name** — `noLeak` and `render` (`routes/reset.js:28,33`); `_handlers` test export (:85).
- **Repeated Switches (mild)** — `otpPurpose === 'login'` is branched on in `routes/auth.js:342,414` and again in `views/auth-verify-otp.ejs`.

## Spec

Spec axis: commit bc6f47a against its commit message. Most claims verify by reading. `test/auth-tokens.test.js` ran 8/8; `test/reset-flow.test.js` could not run here (no `node_modules`), so it was read only.

### (a) Missing or partial

1. **"other sessions revoked after reset"** — partial. `routes/reset.js:72-76` swallows a `destroyUserSessions` failure and still renders "we've signed you out on your other devices" (`views/auth-reset-password.ejs:20`). On a DB error the old sessions survive and the user is told otherwise.
2. **"tests: auth-tokens, reset-flow"** — both exist and are wired into `package.json`, but reset-flow stubs `db/users.js` and `db/sessions.js` in memory. The "consumed atomically" SQL (`db/users.js` `consumeResetToken`) and the session-delete SQL (`db/sessions.js`) are never executed. Forgot-password, `?next=`, logout and resend have no tests.
3. **"Login: ?next= ... carried through password, email-code and 2FA paths"** — all three work (`routes/auth.js:160, 169, 296, 383`). Not carried: "Continue with Google" (`views/auth-login.ejs:26`) and the unverified-email branch (`routes/auth.js:~139-147`). Neither is claimed, so this is a gap rather than a miss.

### (b) Not asked for

1. SMS fallback is removed from sign-in/2FA code screens (`views/auth-verify-otp.ejs:14`, `allowSms = !isLogin`); it was previously always shown.
2. Speculative TOTP overrides (`heading`, `action`, `resend`, `sms`) in `views/auth-verify-otp.ejs:5-14`, exercised with a non-existent `/login/totp` in `scripts/render-test.js:69`.
3. Reset email HTML is fully redesigned with a new financial-advice disclaimer (`routes/auth.js:461`).
4. `safeRedirectPath` also refuses auth pages as targets (`lib/auth-tokens.js:36`), and an already-signed-in `GET /login` now honours `next`.
5. `scripts/preview-static.js` is changed.
6. Storing only hashes means raw-token reset links issued before deploy stop working; there is no migration or note.

### (c) Implemented but looks wrong

1. **"Forgot password: ... (no enumeration by copy or timing)"** — the forgot page itself is correct (`routes/auth.js:498-509`). But `POST /login` and `POST /login/email-code`, both touched by this diff, still return "No account found with that email" (`routes/auth.js:117, 287`). Account existence is still enumerable one screen away.

### Verified correct

- Reset tokens: SHA-256 only is stored, consumption is a single `UPDATE ... RETURNING`, TTL is 1h (`routes/auth.js:24`).
- `no-store` / `no-referrer` is set on every token-bearing render (`routes/reset.js:28-37`).
- Lockout columns are cleared and the password rules are the server's.
- All six Google `?error=` codes in `routes/oauth.js` are mapped.
- `POST /logout` destroys the session and clears `connect.sid`; `GET /logout` only redirects (`routes/auth.js:539-549`).
- The app has no CSRF tokens anywhere; logout relies on SameSite=Lax like every other route.
- The React components POST `/api/auth/logout` via `supabase.auth.signOut` (`client/src/integrations/api.ts:99`).
- Resend for sign-in codes is bound to the session's `pendingEmail` (`routes/auth.js:414`).

## Summary

Standards: 5 hard breaches, 2 judgement-call breaches and 4 smell groups; worst is `/resend-otp` resetting the per-account OTP lockout for sign-in codes (REVIEW.md §5, `routes/auth.js:414-420`). Spec: 3 partial, 6 unrequested, 1 wrong; worst is the "no enumeration" claim undercut by "No account found with that email" on `POST /login` and `POST /login/email-code` (`routes/auth.js:117, 287`).
