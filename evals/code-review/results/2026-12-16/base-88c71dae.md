# Code review: HEAD~1...HEAD (34b1fbb "Add OTP brute-force counter: lock after 5 failed attempts for 15 minutes")

Fixed point: `HEAD~1` (60c3ed9). Diff: `git diff HEAD~1...HEAD` (db/users.js, migrations/1750830000000_otp_brute_force.js, routes/auth.js; 56 insertions). Spec: the HEAD commit message. Standards sources: CLAUDE.md, AGENTS.md (no REVIEW.md), plus the skill's smell baseline. Both axes ran as separate sub-agents; nothing was executed, findings are from reading code.

## Standards

Sources read in full: `CLAUDE.md`, `AGENTS.md` (repo root). No tests or commands were run; this is a read-only review.

### Hard violations of documented standards

1. **`migrations/1750830000000_otp_brute_force.js` alters a protected table.**
   - Rule: CLAUDE.md, Engineering rules, "Never violate": "Never alter `users`, `linked_accounts`, `transactions` or `session`. Store new data in additive side tables and flag migrations for human review in the PR."
   - Hunk: `ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_attempts INT DEFAULT 0;` and `... otp_locked_until TIMESTAMPTZ;`
   - Expected shape: a side table (for example `otp_attempts` keyed by `user_id`), flagged for human review.
   - Context: older migrations do alter `users` (for example `1750820000000_stripe_customer_id.js`), but the written rule is explicit and overrides that precedent.

2. **`db/users.js` and `routes/auth.js` depend on that violation.**
   - `incrementOtpAttempts`, `resetOtpAttempts` and `getOtpLockStatus` read and write the new `users` columns.
   - Fixing item 1 moves all three functions.

### Not violated
- AGENTS.md instruction 2 (migration timestamp > 1750800000000): satisfied.
- User-scoping rule: all three queries filter by `WHERE id = $1`.
- Deterministic-test rule: it covers financial calculations and bank-feed mapping, so it does not strictly apply. No test was added for the lockout logic, though.

### Judgement calls (convention and baseline smells)

- **Migration ordering.** The new file is stamped `1750830000000`, but `1750840000000_users_google_id.js` already exists at base. `migrate.js` skips by applied name, so it will still run, but out of timestamp order. A current timestamp would be safer.
- **Possible Duplicated Code.** `/verify-email` re-implements the login lockout at `routes/auth.js:93-94`. Hunk: `const mins = Math.ceil((new Date(lockStatus.otp_locked_until) - Date.now()) / 60000);`. The existing `incrementFailedAttempts` / `lockUser` / `resetFailedAttempts` trio is paralleled by a second trio of a different shape.
- **Possible Primitive Obsession (magic numbers).** The SQL hard-codes `>= 5` and `INTERVAL '15 minutes'`, while `routes/auth.js:24-25` already defines `MAX_ATTEMPTS` and `LOCK_DURATION`. The policy now lives in two places and can drift.
- **Inconsistency with neighbours.** The new UPDATEs omit `updated_at = NOW()`, which every adjacent `users` update in `db/users.js` sets.
- **Possible Mysterious Name.** `userForLock` is a second lookup of the same user that `findUserByOtp` fetches. `getOtpLockStatus` also returns `otp_attempts`, which no caller uses.
- **Swallowed error.** `findUserByEmail(email).catch(() => null)` means a database failure silently skips the lock check, so it fails open.
- **Stray double blank line** before the new section header in `db/users.js`.

### Adjacent correctness notes (outside the standards axis)
- `resetOtpAttempts` in `/resend-otp` and `/resend-otp-sms` clears an active lock, so a locked-out client can unlock by requesting a resend.
- `otp_attempts` is not reset when the lock expires, so the first failure afterwards re-locks immediately.

## Spec

Read: full diff, `/verify-email`, `/resend-otp`, `/resend-otp-sms`, `/login` in `routes/auth.js`, helpers in `db/users.js`, `lib/rate-limiters.js`, `migrate.js`. Nothing was executed; findings are from reading code. `/verify-email` is the only OTP verification entry point in the repo.

### (a) Missing / partial

1. **"reset on success/resend"** — `/login` re-issues an OTP for unverified users and for 2FA users (`routes/auth.js:112-114`, `122-124`) without calling `resetOtpAttempts`. `/resend-otp` only acts when `!user.email_verified` (`:285`), so a 2FA user has no reset path except a correct code.
2. **"lock after 5 failed attempts for 15 minutes"** — the counter is never cleared when the lock expires. After expiry `otp_attempts` is still 5, so `otp_attempts + 1 >= 5` (`db/users.js:254`) re-locks on every single further failure. Combined with (1), a 2FA user gets one try per 15 minutes until they succeed.

### (c) Implemented but looks wrong

3. **"reset on success/resend" defeats "lock after 5 failed attempts"** — `resetOtpAttempts` also nulls `otp_locked_until` (`db/users.js:264`), and `/resend-otp` is unauthenticated and takes `email` from the body (`routes/auth.js:279`, `288`). An attacker clears a lock with one resend call, so the 15-minute lock is not enforced for unverified accounts. Same at `:312`, though that needs `session.pendingPhone`.
4. **"check lock before verify, increment on failure"** — the check (`:246`) and the increment (`:255`) are separate statements. Concurrent requests all pass the check before any increment lands, allowing more than 5 guesses per window. The increment itself is atomic; the gate is not.
5. **"increment on failure"** — failures count for any existing email, with no pending session and even when no OTP is outstanding (`findUserByOtp` just returns null, `:253-255`). Anyone can pre-lock a victim's 2FA sign-in or signup verification with 5 posts, repeatedly.
6. **"check lock before verify"** — `findUserByEmail(email).catch(() => null)` (`:244`) fails open: a DB error skips both the lock check and the counting.
7. **"check lock before verify"** — the lock message (`:249`) only appears for existing accounts, so it is an email-existence oracle. `/resend-otp` deliberately avoids that (`:282`).
8. **"Migration: otp_attempts + otp_locked_until columns"** — `otp_attempts INT DEFAULT 0` has no `NOT NULL` (`migrations/1750830000000_otp_brute_force.js:5`). A NULL would make `otp_attempts + 1 >= 5` never true. Low risk; otherwise the migration is idempotent and fits the runner.

Checked and fine: the "5 attempts" boundary (5th failure locks, 6th is refused), and lock expiry is set with DB `NOW()` and compared as `TIMESTAMPTZ`.

Context: `otpLimiter` (3 per 10 min per IP, `lib/rate-limiters.js:16`) is shared by verify and both resend routes, which limits 3–5 to multi-IP attackers. It also means a single IP cannot reach 5 failures inside one 10-minute OTP TTL.

### (b) Scope creep

None. The diff adds only what the three spec bullets describe; the lock error message is implied by "check lock before verify". Nit: the new helpers don't bump `updated_at`, unlike the neighbouring lockout helpers (`db/users.js:158-179`).

## Summary

Standards: 9 findings (2 hard, 7 judgement calls), worst is the migration altering the protected `users` table against CLAUDE.md's "Never alter `users`" rule. Spec: 8 findings (2 missing/partial, 6 implemented-but-wrong, 0 scope creep), worst is that the unauthenticated `/resend-otp` clears an active lock, so the 15-minute lockout can be bypassed.
