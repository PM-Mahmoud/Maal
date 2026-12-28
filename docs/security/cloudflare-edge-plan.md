# Cloudflare edge protection plan

Status: **plan only**. Plan: **Free** (Mahmoud, 17 Dec 2026; revisit Pro when Stripe goes live). Nothing here is applied yet. Every Cloudflare dashboard
change needs Mahmoud's go, and the rules go on only after the nameservers move
from GoDaddy to Cloudflare (owned by the DigitalOcean migration work, not this
doc). Written 17 Dec 2026.

## What we protect

| Hostname | Serves | Proxied (orange cloud) |
|---|---|---|
| `hellomaal.com`, `www` | Public site | Yes |
| `app.hellomaal.com` | Signed-in app, API, Stripe webhook, crons | Yes |
| `support.hellomaal.com` | Support site | Yes if we host it. If it is a third-party help desk that needs its own certificate, leave it DNS-only and protect it on that vendor |
| Mail records (MX, SPF, DKIM for Resend, DMARC) | Email | **Never** proxied |

Every A, AAAA and CNAME record that points at our origin is proxied. A
grey-cloud record pointing at the origin would leak its address and let
traffic skip every rule below.

## What the app already does (no Cloudflare needed)

- **Origin lock** (`lib/origin-lock.js`). With `ORIGIN_SECRET` set, every
  request except `GET/HEAD /health` must carry `X-Maal-Origin-Secret`. Direct
  hits on the host's own address (Render URL, or `*.ondigitalocean.app`) get
  403. When the header is valid, rate limits key on `CF-Connecting-IP`.
  Steps: DEPLOY.md, "Enable Cloudflare origin enforcement".
- **App rate limits** (`lib/rate-limiters.js`): sign-in, sign-up, email codes,
  password reset, OTP, forms, exports, market data. These stay as the main
  limits, because Cloudflare's Free plan limits are coarse (below).
- `/admin` pinned to `ADMIN_HOST` and `ADMIN_ALLOWED_IPS` (`lib/admin-gate.js`).
  `/internal/*` needs a bearer secret.

Cloudflare adds what the app cannot do: absorb DDoS, drop known attack
payloads before they reach Node, challenge bots, and hide the origin.

## Plan limits that shape the rules (checked 17 Dec 2026)

| | Free | Pro (US$25/mo monthly, US$20 annual) |
|---|---|---|
| DDoS protection (L3/4 and HTTP) | Unmetered, always on | Same |
| Managed WAF rules | Free Managed Ruleset only | Cloudflare Managed + OWASP Core Ruleset |
| Custom WAF rules | Yes | Yes, more |
| Rate limiting rules | 1 rule, path only, 10 s window, 10 s block, per IP | 2 rules, host/path/query, up to 60 s window, up to 1 h block |
| Bots | Bot Fight Mode (**cannot be skipped** for any path) | Super Bot Fight Mode (supports skip rules) |
| Leaked credentials check | One field | Full |
| Turnstile (invisible CAPTCHA) | Free on any plan | Same |

Sources: Cloudflare docs on [rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/),
[WAF](https://developers.cloudflare.com/waf/), [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)
and [plans](https://www.cloudflare.com/plans/).

## Traffic that must never be challenged

| Caller | Path | How it gets through |
|---|---|---|
| Stripe | `POST /billing/webhook` | Custom rule **Skip** (managed rules, rate limit). Signature checked in `routes/billing.js`. Bot Fight Mode cannot be skipped, so on Free it stays **off** (or Stripe's published webhook IPs go in IP Access rules as Allow) |
| Host health check | `GET /health` | Comes from inside the platform, not through Cloudflare. Origin lock already lets it through |
| cron-job.org (radar, constants drift) | `/internal/*` | Skip rule on path + `Authorization` header present; the app checks the bearer secret |
| DigitalOcean scheduled jobs | Run scripts directly, no HTTP | Not affected |
| Google sign-in return | `GET /auth/google/callback` | Normal browser traffic; no challenge on GET |
| Bank feed return (sandbox) | `GET /bank-feeds/:provider/callback` | Normal browser traffic |

## Rules to apply (Free plan)

Order matters: skips first.

1. **SSL/TLS**: Full (strict). Always Use HTTPS on. Minimum TLS 1.2. HSTS stays
   in the app (helmet), not doubled at the edge.
2. **Custom rule "Skip for machine callers"**: `(http.request.uri.path eq "/billing/webhook" and http.request.method eq "POST") or starts_with(http.request.uri.path, "/internal/")`
   → Skip: managed rules, rate limiting, security level.
3. **Free Managed Ruleset**: on, default action.
4. **Custom rule "Block what we never serve"**: paths like `/wp-admin`,
   `/wp-login.php`, `/.env`, `/.git`, `/xmlrpc.php`, `/phpmyadmin`, `/cgi-bin`
   → Block. Cuts scanner noise from logs and Sentry.
5. **Custom rule "Admin from outside"**: `starts_with(http.request.uri.path, "/admin")`
   and source IP not in the admin list → Block. Doubles `ADMIN_ALLOWED_IPS`.
6. **Custom rule "Challenge risky sign-ups"**: `POST` to `/signup`,
   `/signup/email-code`, `/api/auth/signup` from outside Australia
   (`ip.src.country ne "AU"`) → Managed Challenge. Members are Australian;
   travellers get a challenge, not a block. Needs Mahmoud's call (below).
7. **Rate limiting rule (the one Free allows)**: path in sign-in and sign-up
   paths (`/login`, `/signup`, `/login/email-code`, `/signup/email-code`,
   `/verify-email`, `/forgot-password`, `/reset-password`, `/api/auth/login`,
   `/api/auth/signup`), more than 10 requests in 10 s per IP → Block 10 s.
   A burst guard only; the app's own limiters do the real work.
8. **Bot Fight Mode**: **off** on Free, because it can't be skipped for the
   Stripe webhook. Use Turnstile on sign-up instead (follow-up PR below).
9. **Browser Integrity Check**: on (skipped by rule 2 for machine callers).
10. **Origin headers** (one Transform rule, Modify Request Header, on
    `hellomaal.com`, `www.hellomaal.com` and `app.hellomaal.com`):
    **Set** `X-Maal-Origin-Secret` to the static secret, and **Set**
    `X-Maal-Host` to the dynamic value `http.host`. The app trusts
    `X-Maal-Host` only when the origin secret matches (PR 356), so `APP_HOST`
    works only once `ORIGIN_SECRET` is on. Don't add a Host-override Origin
    Rule. Order and rollback in DEPLOY.md (PR 356 branch).
11. **Leaked credentials detection**: on (alerts only; app sign-in unchanged).
12. **Email Address Obfuscation: off. Rocket Loader: off.** Both inject
    Cloudflare scripts without the app's CSP nonce, so the browser blocks
    them. With obfuscation on, every email shows as "[email protected]"
    (seen 18 Dec 2026 on /login and /admin).

If Mahmoud picks Pro: turn on Cloudflare Managed + OWASP rulesets (log mode
for a week, then block), Super Bot Fight Mode with a skip for rule 2's
paths, and a second rate limit for `/api/v1/advisor/*` (per IP, 60 s).

## Stopping throwaway trial accounts

Cloudflare alone can't stop someone with a fresh inbox and a real browser.
The edge rules slow bulk sign-ups; the fix is in the app (follow-up PR):

- **Turnstile** on every sign-up form and the signup API (server checks the
  token with `TURNSTILE_SECRET_KEY`). Free, invisible for most people.
- **Disposable email domain block** at sign-up (static list in `lib/`).
- Trial advisor allowance stays at 25 messages (PR 354).

## DigitalOcean specifics to rehearse before the switch

DigitalOcean's guide for Cloudflare in front of App Platform
([link](https://docs.digitalocean.com/products/app-platform/how-to/configure-external-cdn/))
says not to add the custom domain in App Platform. The migration work follows
it (PR 356):

- `.do/app.yaml` adds no domains in App Platform. Each proxied hostname is a
  CNAME to `<app>.ondigitalocean.app`, with SSL/TLS **Full (strict)**.
- No Host-override Origin Rule. The origin sees
  `Host: <app>.ondigitalocean.app`, and the app reads the visitor's hostname
  from `X-Maal-Host` (rule 10), trusted only with a valid origin secret.
- `<app>.ondigitalocean.app` stays reachable directly; the origin lock covers it.

Rehearse on the temporary app URL: proxied request works, direct request gets
403, `/health` passes, Stripe test webhook returns 200, cron-job.org test run
returns 200, `req.ip` matches the real visitor IP (see
`docs/migration-digitalocean.md`, "Client IP behind DigitalOcean").

## Rollout while Render still hosts (from 17 Dec 2026)

The nameservers moved to Cloudflare on 17 Dec 2026. The apex, `www` and
`_domainconnect` records are DNS only (grey cloud), so nothing above is in
effect yet. Mail records (MX, SPF, DKIM, DMARC for Spacemail and Resend) stay
DNS only for good.

Stage 1, about 15 minutes, each step reversible on its own:

1. Render dashboard → Custom Domains: confirm `hellomaal.com` and
   `www.hellomaal.com` show certificates issued (Render's Cloudflare guide
   says to proxy only after that).
2. Cloudflare → SSL/TLS: **Full (strict)** (Render serves a valid public
   certificate; drop to Full only if strict errors). Always Use HTTPS on,
   minimum TLS 1.2. Remove any AAAA record for the apex or `www` (Render has
   no IPv6).
3. Create rules 2 to 7, 9 and 11 above. They do nothing until the proxy is on.
4. DNS: switch `hellomaal.com` and `www` to **Proxied**. Leave
   `_domainconnect` and mail records DNS only.
5. Run "Checks after applying" (below). Rollback: switch the two records back
   to DNS only; traffic returns to Render direct within the 5-minute TTL.

Stage 2 (after a day of clean Security Events): the origin header Transform
rule (rule 10) and `ORIGIN_SECRET` on Render, in the order in DEPLOY.md.
`X-Maal-Host` is harmless on Render until `APP_HOST` is set.

Stage 3 is the DigitalOcean switch: the proxied records move to CNAMEs for
`<app>.ondigitalocean.app`, the rules stay as they are.

## Checks after applying

- Security Events shows no blocks on `/billing/webhook` or `/internal/*`.
- Stripe dashboard: last webhook deliveries 200.
- cron-job.org: next runs 200.
- Sign-in, sign-up, Google sign-in, password reset work from an AU phone on
  mobile data and from a laptop.
- `curl https://<origin-host>/` without the header returns 403.

## Rollback

Each rule can be switched off on its own. For the origin lock, unset
`ORIGIN_SECRET` first, then remove the Transform rule. Turning the orange
cloud off for a record sends traffic straight to the host (rules no longer
apply, origin lock must be off first).
