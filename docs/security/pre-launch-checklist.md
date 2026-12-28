# Pre-launch security checklist

One list to work through before a launch or a hosting move (HEL-244). It merges
the common "AI-built app" security lists into the items that apply to Maal.

Each row says what to check, where the control lives, and how to re-check it.
"Automated" rows fail `npm test` or CI if they regress. "Manual" rows need a
person and a dashboard.

Last worked through: 14 December 2026, against `main` at `01bdebae`.

## How to run it

```bash
npm test
node scripts/render-test.js
BASE_REF=origin/main bash scripts/ci-secret-scan.sh
npm audit --omit=dev
```

Then go through the manual rows, and re-do the "Hosting move" section on the
new host before switching DNS.

## Secrets and client bundle

| Check | Status | Evidence and re-check |
|---|---|---|
| No keys shipped to the browser | Pass, manual | `client/src` reads no `import.meta.env` values. Re-check: `grep -rn "import.meta.env" client/src`. |
| No source maps in the served bundle | Pass, manual | `client/vite.config.ts` sets no `sourcemap`; `public/app` holds no `.map` files. Re-check: `find public/app -name '*.map'`. |
| No secrets committed | Pass, automated (new lines only) | `.claude/hooks/pre-commit` and `scripts/ci-secret-scan.sh` scan changed lines against `.claude/hooks/secret-patterns.txt`. `.env*` is git-ignored. |
| Git history scanned for old secrets | **Open** | The scan covers new lines only. Tracked in HEL-261. |
| No secrets or personal data in logs | Pass, automated | `lib/safe-log.js` and `test/safe-log.test.js`. |
| Dependencies free of known vulnerabilities | Pass, automated | Dependabot (`.github/dependabot.yml`); `npm audit` reported 0 on the date above. |

## Authentication and sessions

| Check | Status | Evidence and re-check |
|---|---|---|
| Every API route refuses signed-out callers | Pass, automated | `test/signed-out-api-routes.test.js` calls all routes mounted under `/api` signed out. 9 routes are public on purpose and listed in that file. |
| Session cookie flags | Pass, automated | `httpOnly`, `sameSite=lax`, `secure` in production (`lib/session-cookie.js`, `test/session-cookie.test.js`). |
| Login and one-time-code brute force | Pass, automated | `authLimiter`, `otpLimiter`, per-account and per-network lockout (`test/auth-hardening.test.js`, `test/otp-lockout-per-ip.test.js`). A client can't choose the address it is limited by (`test/proxy-trust.test.js`). |
| Two-factor cannot be skipped | Pass, automated | `test/two-factor-login.test.js`. |
| Password reset | Pass, automated | Random token, only its hash stored, single use, expiry (`lib/auth-tokens.js`, `test/reset-flow.test.js`, `test/auth-tokens.test.js`). |
| Cross-site requests (CSRF) | Pass, automated | Cross-site writes are refused by Fetch Metadata and origin checks in `lib/security-headers.js` (`test/security-headers.test.js`, `test/aikido-web-hardening.test.js`). No CORS headers are sent, so other origins cannot read responses. |
| Admin area | Pass, automated (Cloudflare Access set-up is manual) | Closed in production unless Cloudflare Access is configured; then Access sign-in with a second factor, an email allow-list and `ADMIN_PASSWORD`. Per-person sessions (15 minutes idle, 8 hours at most) and activity log (`test/cf-access.test.js`, `test/admin-routes.test.js`). Set-up: `DEPLOY.md`. HEL-282. |
| Cron and internal endpoints | Pass, automated | Bearer secret only (`test/cron-auth.test.js`). |

## Access to each user's data

| Check | Status | Evidence and re-check |
|---|---|---|
| Per-user filtering in SQL | Pass, automated | `test/ownership-audit.test.js` and the audit in `docs/security/ownership-audit-2026-11.md`. |
| Another user's record by ID | Pass, automated | `test/cross-user-access.test.js` (vault, transactions, goals), `test/advisor-threads.test.js`, `test/forecast-api.test.js`, `test/imports-service.test.js`. |
| Generic table endpoint | Pass, automated | Allow-listed tables and columns, `user_id` never writable (`test/generic-table-guard.test.js`). |
| Shared (household, accountant) access | Pass, automated | Consent and scope checks (`test/household-consent.test.js`, `test/collaboration.test.js`, `test/collaboration-shared-read-scope.test.js`). |
| SQL injection | Pass, manual | Queries are parameterised. The few interpolated fragments are constants or allow-listed names. Re-check: ``grep -n 'query(`[^`]*\${' routes db services``. |
| Uploads | Pass, manual | 10 MB limit, memory storage, MIME allow-list in `routes/api.js`; files are served as attachments. |

## Payments and plans

| Check | Status | Evidence and re-check |
|---|---|---|
| Webhook signature | Pass, automated | `test/billing-webhook.test.js` rejects a forged event. |
| Webhook replay | Pass, automated | Each Stripe event id is handled once (`db/stripe-events.js`, `test/stripe-events-db.test.js`). |
| Price and trial set on the server | Pass, automated | `resolvePrice()` in `routes/billing.js`; the client sends only a plan name (`test/billing-prices.test.js`, `test/membership.test.js`). |
| Plan gating on the server | Pass, automated | `effectivePlanFor` and `lib/plan-limits.js` on every metered route (`test/plan-limits.test.js`, `test/usage-limit.test.js`). |
| Codes redeemed many times at once | Pass, automated | `test/aikido-billing.test.js`, `test/referrals.test.js`. |

## Advisor (AI)

| Check | Status | Evidence and re-check |
|---|---|---|
| Burst and monthly limits | Pass, automated | 20 a minute per user (`test/quota-limiters.test.js`) and monthly plan quotas. |
| Prompt injection from documents and preferences | Pass, manual | Vault text and user preferences sit in delimited blocks the prompt tells the model not to obey (`services/advisor.js`). The advisor has no tool that changes financial records or moves money; its one writing tool creates a watch when the member asks for one. |
| Figures come from the user's data | Pass, automated | Widgets are filled on the server from a source allow-list (`test/advisor-widgets.test.js`). |
| Education-only wording | Pass, on `main` only | `npm run eval` (12 cases) runs on pushes to `main`. |
| Provider spend ceiling | **Manual** | Quotas cap each user, not the total. Confirm a budget alert is set in each model provider's console. |

## Platform

| Check | Status | Evidence and re-check |
|---|---|---|
| Security headers and CSP | Pass, automated | `lib/security-headers.js`, `test/security-headers.test.js`. |
| Errors shown to users | Pass, manual | Handlers return fixed messages and log through `safeError`; `server.js` has a final error handler. |
| Outbound webhooks (SSRF) | Pass, automated | Private addresses are refused after DNS lookup (`lib/webhook-http.js`, `test/extensibility.test.js`). |
| Backups can be restored | Pass, automated | Daily `scripts/verify-backup-restore.js`; see `docs/backup-restore-verification.md`. |
| Database role | **Manual, not yet done on production** | The code supports a row-access-only app role with the owner role kept for migrations (`lib/db-role.js`, `test/db-role.test.js`, `test/db-role-db.test.js`). Set-up steps are in `DEPLOY.md`, "Database roles". Re-check: `npm run db:role-check` prints `OK`. |
| Security event log | Pass, automated | Sign-ins, failed sign-ins, sign-outs, password resets, two-step changes, exports, bank connections and admin sign-ins go to `security_events` (`lib/security-events.js`, `test/security-events.test.js`). Members see their own in Settings → Security. Kept 400 days. |
| Agent guardrails | Pass, automated | `.claude/settings.json` runs `.claude/guards/agent-guard.js` before each agent shell or file call (`test/agent-guard.test.js`). See `docs/security/agent-guardrails.md`. |

## Open gaps

Found on the 14 December 2026 pass.

1. **Cloudflare Access must be set up for the admin host** (HEL-282). The app
   side is in place and keeps `/admin` closed until it is done (`DEPLOY.md`).
2. **Production still connects as the owner role** (HEL-283). The code and the
   set-up steps are in place (`DEPLOY.md`, "Database roles"); the console and
   host steps are for Mahmoud, best done during the hosting move.

Also tracked: git-history secret scan (HEL-261), error and uptime alerting
(HEL-285), a shared store for rate limits (HEL-286).

## Hosting move

Re-check these on the new host before DNS is switched.

- [ ] `NODE_ENV=production` and `SESSION_SECRET` are set; the app refuses to start in production without the secret.
- [ ] `BASE_URL` is the public origin. Stripe redirect URLs are built from it.
- [ ] Client IP is correct behind the new proxy (see "Client IP behind DigitalOcean" in `docs/migration-digitalocean.md`). Rate limits and lockouts key on it.
- [ ] `/health` shows every integration flag expected in production.
- [ ] Stripe webhook endpoint still points at the live domain and a test event returns 200.
- [ ] Cron jobs send `Authorization: Bearer`, not `?token=`.
- [ ] Response headers on the live site include the CSP and `Strict-Transport-Security`.
- [ ] The backup verification job ran on the new host and passed.
- [ ] Old host: environment variables deleted and services suspended after the quiet week.
