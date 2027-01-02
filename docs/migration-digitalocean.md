# Migration runbook: Render (Singapore) → DigitalOcean App Platform (Sydney)

**Status:** done; moved on 2 January 2027, Render removed on 3 January · **Written:** 2026-09-29 · **Updated:** 2027-01-03 · **Config:** [`.do/app.yaml`](../.do/app.yaml)

## Where it stands (3 January 2027)

- Render is gone: its four custom domains, its DNS targets and the service. There
  is no way back to it. To undo a bad release, redeploy an earlier one in
  DigitalOcean.
- Before removal, every setting was compared on both hosts by salted fingerprint,
  with no values shown, and they matched.

- `app`, `www`, `admin` and the bare domain run on DigitalOcean through four
  routes to the Worker `hellomaal-digitalocean`. The practice address is gone.
- Passed on the live addresses: public pages, app pages, a Google sign-in, admin
  through Access, and refusals of unsigned Stripe and bank feed webhooks.
- Passed on the practice address: emailed-code sign-in and Vault files.
- Admin needed two fixes: the Access token under our own header name, and a
  saved admin password that had changed in the bulk paste.
- The bare domain stayed on Render at first. It had an A record to Render's
  shared address, and Cloudflare then lets Render's zone answer before our Worker
  route. A proxied CNAME, like `www` has, fixed it. Check every hostname for the
  `x-do-app-origin` header, not just for the right page.
- Not seen yet: a real Stripe event, and DigitalOcean applying a new migration by
  itself. Watch the `migrate` job on the first release that has one.
- Sections 1 to 4 below are the record of how it was done.

## 31 December 2026 plan (what we followed)

It replaces the December plan and steps 1 to 6 below wherever they differ.
Deadline: Render charges again on 1 January 2027.

**Today:** DNS is on Cloudflare (Free), proxied, with the origin secret on. The
public site is `www.hellomaal.com`, the app is `app.hellomaal.com`, and
`admin.hellomaal.com` sits behind Cloudflare Access. `help.hellomaal.com` is on
Cloudflare Pages and doesn't move. Render runs one web service.

### 1. Build a copy with no traffic

1. Create the app from `.do/app.yaml` in Sydney. Don't add any domain to it.
   Done on 31 December: the app is named `hellomaal`. DigitalOcean refuses
   `disable_edge_cache` and `disable_email_obfuscation` without a custom domain,
   so `lib/keep-emails-readable.js` protects the addresses in our pages instead.
   Check on the copy that they show and that answers stream.
2. Copy every variable Render sets, exactly. `MIGRATION_DATABASE_URL` and
   `DB_APP_ROLE` go on the `migrate` job only. Leave `ORIGIN_SECRET` empty for
   now, or the temporary address answers 403.
3. Check the deploy log: Node 24, "Nothing to build", then the `migrate` job
   with no new migrations. Then check `/health` on the temporary address.
4. Compare `/internal/health` on both hosts. A `false` that is `true` on Render
   is a missing variable.

Both copies use the live database at once. That is safe: migrations, imports,
the daily sweep, snapshots and reminders each take a lock or refuse a second copy.
One exception: each start marks any research report still running as interrupted,
on either host, so don't run one while the other host deploys.

### 2. Rehearse through Cloudflare

Done on 31 December at `do-test.hellomaal.com`. What it showed:

- A proxied CNAME straight to the `*.ondigitalocean.app` address answers **526**:
  DigitalOcean's certificate doesn't cover our hostname, and its CDN guide says
  not to add a proxied domain to the app. Keep SSL on Full (strict).
- A small Worker, [`infra/cloudflare/digitalocean-worker.mjs`](../infra/cloudflare/digitalocean-worker.mjs),
  fixes it by calling the app by its own name. It runs after the "Origin headers"
  Transform Rule, so the secret and hostname headers arrive. It also sets
  `X-Maal-Client-IP`, so DigitalOcean has `VISITOR_IP_HEADER=X-Maal-Client-IP`,
  and repeats the Cloudflare Access token as `X-Maal-Access-Jwt` for `/admin`.
- With `ORIGIN_SECRET` set, the `*.ondigitalocean.app` address answers 403 to
  everything except `/health` and public build files its edge already holds.
- Passed: public pages, emailed-code sign-in, the visitor's own address in the
  security list, app pages, Ask HelloMaal streaming, and Vault files stored by
  one host and opened on the other.
- Failed on 2 January: admin answered 404 after an Access sign-in, so its route
  was deleted. The token is now also sent under our own header name, and the log
  says which Access check refused a request.
- Not tried yet: finishing a Google sign-in (Google doesn't know the practice
  hostname) and a real Stripe event.

**Limit:** Workers Free allows 100,000 requests a day, reset at midnight UTC.
Past that every address answers error 1027, webhooks included. Move to Workers
Paid (US$5 a month) before opening to the public. If 1027 ever appears, upgrade.

### 3. Switch (Mahmoud says yes first)

1. Agree a quiet hour with no merges to `main`, and check DigitalOcean runs the
   newest commit. Write down the four current DNS targets, outside this
   public repo: they are the way back. Check that the "Origin headers" rule sets both
   headers on all four hostnames.
2. Deploy the Worker as `hellomaal-digitalocean`, with its `workers.dev` address
   off. Leave DNS alone.
3. Add the fail-closed route `admin.hellomaal.com/*` first and open admin through
   Access. If it answers 404, delete the route, read the `[admin-gate]` line in the
   Runtime Logs for the reason (no line means the hostname or an IP limit), and don't loosen the admin check. Then add `app.hellomaal.com/*`,
   `www.hellomaal.com/*` and `hellomaal.com/*`. Traffic moves when each route is
   saved. Don't add `help.hellomaal.com`.
4. Check: `hellomaal.com` goes to `www`, `app` signs in with Google and an email
   code, a Vault file uploads and one stored by Render opens, a Stripe test event
   returns 200, the bank feed webhook answers 401 without a signature (404 = feed
   off, 503 = secret missing) and the callback works, cron-job.org's next runs
   succeed, and Sentry shows the new release. `/health` answers 404 on public hostnames by design.
5. Remove the practice Worker, its route, the `do-test` DNS record and its entry
   in the Transform Rule.

**Way back (until Render was removed):** delete the four routes. DNS still points at Render, so traffic
returns there at once. Nothing is lost, because both hosts use the same database
and Vault storage. It works only while Render still runs. Once DNS points at
DigitalOcean (section 4), put the old targets back first, then delete the routes.

### 4. Stop Render (Mahmoud says yes again)

1. Check that `VAULT_ENCRYPTION_KEY` and the other encryption keys are saved
   outside Render, and that a Vault file stored by Render opened on DigitalOcean.
   Deleting the service deletes its copy.
2. Moving the Render workspace to the free Hobby plan before 1 January should
   avoid the US$25 plan fee, and keeps the old service as the way back for about
   US$0.81 a day (2 GB size, billed by the second). Check the Billing page.
3. Remove the custom domains from the Render service first: while Render still
   claims a hostname, Cloudflare can send it there ahead of our own settings.
   Render adds the bare domain with `www` and removes them together, so do
   `admin`, then `app`, then `www`, checking each before the next one.
4. Straight after each one, point its DNS record at the `*.ondigitalocean.app`
   address, still proxied, so no record names a Render address that someone else
   could claim. The Worker still answers for them. Look for `x-do-app-origin`.
5. Delete the service when the way back isn't needed. Then remove `render.yaml`.

---

## Earlier December plan (17 December, partly done)

Checked on 17 Dec 2026 against the live setup:

- **Render runs one service only:** the web app (`Maal`, Singapore, 1 CPU / 2 GB,
  `node server.js`, no health check). The import worker and the two backup jobs in
  `render.yaml` were never created, so backup verification is not running today.
  The live build runs `npm install && npm run migrate` and serves the committed
  client bundle in `public/app/`.
- **DNS is at GoDaddy, not Cloudflare** (nameservers `ns73/ns74.domaincontrol.com`).
  The `server: cloudflare` header comes from Render's own edge. So none of our
  Cloudflare rules (origin secret, WAF, rate limits) can be on today.
  `hellomaal.com` is an A record to Render and redirects to `www`.
- **Node:** Render ran 20.11, which crashed on `require()` of an ES module
  (#328, #341). Node 20 is out of support. This branch pins **Node 24** (LTS until April 2028)
  (`engines` for DigitalOcean, `.nvmrc` for Render, CI and Docker). The full
  `npm test` suite passes on 24.24 (and on 22.24).

### Target

| Piece | DigitalOcean App Platform, Sydney | Monthly |
|---|---|---|
| Web (`npm start`) | `apps-s-1vcpu-2gb`, 1 instance | US$25 |
| Migrations | `PRE_DEPLOY` job, once per deploy | cents (billed only while running) |
| Backup verification and marker | `SCHEDULED` jobs, 18:00 and 12:00 UTC | cents |
| Import worker | left out until bank-feed sandbox testing starts (it polls Neon every second) | US$5 when added |
| Dedicated egress IP | only if Neon's IP allow-list is on | US$25 |
| DNS, proxy, WAF | Cloudflare Free | US$0 |
| Database, Vault files | Neon Sydney, Cloudflare R2 | unchanged |

Render today: the 2 GB web service is US$25 a month plus any workspace plan fee
(check Render → Billing). So hosting costs about the same; the gain is a Sydney
host next to the database (about 175 ms saved on every query) and Cloudflare in front.

### Phases

Each phase is reversible on its own and has no planned downtime.

0. **Move DNS to Cloudflare.** Add the zone on Cloudflare Free, check the
   imported records match GoDaddy exactly (including mail: MX, SPF, DKIM for
   Resend, any verification TXT), keep every record grey-clouded (DNS only),
   then change the nameservers at GoDaddy. Rollback: put GoDaddy's nameservers
   back. Mail must keep working, so compare the records twice.
1. **Build on DigitalOcean without traffic.** Steps 2 to 4 below. Copy every
   Render variable. Test on the `…ondigitalocean.app` URL.
2. **Cut over `hellomaal.com` and `www`.** Step 5 below, done in Cloudflare.
   Keep Render running for a week as the rollback target.
3. **Move the app to `app.hellomaal.com`.** A code PR: marketing pages stay on
   `hellomaal.com`, signed-in routes move to `app.` with 301 redirects, and
   `BASE_URL` becomes `https://app.hellomaal.com`. Update the Google sign-in
   redirect URI, the Stripe webhook URL, the bank-feed callback, cron-job.org
   URLs and email links. The session cookie is host-only, so members sign in
   once more. Ship in a quiet window.
4. **Create `support.hellomaal.com`.** Content to be decided (help pages and
   the contact form, or an external help desk).
5. **Turn on Cloudflare protection.** Proxy on (orange cloud) after DO shows
   each domain as Active, SSL mode Full (strict), origin secret on (see
   `DEPLOY.md`), then WAF and rate-limit rules. With the origin secret on, rate
   limits use Cloudflare's visitor address, which also settles the
   *Client IP behind DigitalOcean* check below.
6. **Stop Render billing.** After a quiet week on DigitalOcean: delete the
   Render service, drop the workspace to Hobby, delete `render.yaml`.

## Why

The app runs on Render in **Singapore**; the Neon database is in **Sydney**
(AWS `ap-southeast-2`). Every query crosses between them — measured at
**~175 ms per round-trip** (`/health`, one `SELECT 1`, ≈ 409 ms vs ≈ 233 ms for a
static file). A dashboard load needs dozens of queries, so it took **23–28 s**
(PR #76 reduces the query count but cannot remove the distance).

The database stays in Sydney: AU data residency is a non-negotiable in
`MAAL-AI-EXECUTION-PLAN.md`. Render has no Australian region, so the **app**
moves to DigitalOcean App Platform, region `syd`, next to the database.

**Expected result:** per-query cost drops from ~175 ms to a few ms; the dashboard
should load in ~1–2 s. Australian users also stop routing every click via
Singapore.

## What moves, what doesn't

| Piece | Today (Render) | After |
|---|---|---|
| Web service (`npm start`) | Render web, Singapore | DO service `web`, Sydney |
| Import worker (`npm run worker`) | Render worker | DO worker `import-worker` |
| Migrations | inside every service's build (runs 4× per deploy) | DO `PRE_DEPLOY` job, once per deploy |
| Backup verification (18:00 UTC) + backup marker (12:00 UTC) | Render cron | DO `SCHEDULED` jobs, same times |
| Database | Neon Sydney | **unchanged** |
| Vault files | Cloudflare R2 | **unchanged** |
| Domain | hellomaal.com → Render | hellomaal.com → DO |
| External cron (radar, digest, constants drift) | cron-job.org → `https://hellomaal.com/internal/...` | **unchanged** (same URLs follow the domain) |
| Logged-in users | sessions in Postgres | **stay logged in** (same DB) |

## Before you start

- [ ] PR #76 merged (it removes wasted queries regardless of host).
- [ ] Pre-launch security checklist worked through:
      [docs/security/pre-launch-checklist.md](security/pre-launch-checklist.md).
- [ ] A DigitalOcean account with billing set up. Rough cost for this spec:
      web 1 GB + worker 0.5 GB + short jobs — check current App Platform pricing.
- [ ] Access to wherever **hellomaal.com's DNS** is managed (registrar or Cloudflare).
- [ ] Render dashboard open on the **web service → Environment** page.
- [ ] **Neon IP allow-list:** Neon console → Settings → IP Allow. If it's on,
      you'll need to add DO's addresses (App Platform's dedicated egress IP
      add-on) or the new app can't reach the database. If it's off, skip.

## Step 1 — Lower DNS TTL (the day before)

In your DNS provider, set the TTL on the `hellomaal.com` and `www` records to
**300 seconds** (5 min). This makes the switch-over and any rollback quick.
Wait for the old TTL to pass before step 5.

## Step 2 — Create the app on DigitalOcean (no traffic yet)

1. DO dashboard → **Apps → Create App → GitHub** → authorise the
   `PM-Mahmoud/Maal` repo. Or with the CLI:
   ```bash
   doctl apps spec validate .do/app.yaml
   doctl apps create --spec .do/app.yaml
   ```
2. Confirm **region = Sydney (syd)** on every component.
3. **Temporarily remove the `domains:` block** in the dashboard (or leave the
   domain unverified) so DO doesn't try to claim hellomaal.com yet.
4. If the `SCHEDULED` job kind isn't offered in your account, delete those two
   jobs for now and see *Fallback for scheduled jobs* below.

## Step 3 — Copy environment variables

Copy **every** variable from the Render web service (and the worker/cron
services — `BACKUP_RESTORE_DATABASE_URL` lives on the backup-verification cron)
into DO → App → Settings → **App-Level Environment Variables**, ticking
**Encrypt** for each secret.

- The spec pre-declares the known keys; any extra key on Render (e.g.
  `MAAL_WATCHLIST`, `GATEWAY_*`,
  `FEEDBACK_EMAIL`) must be added too. Compare the two
  lists side by side before continuing.
- Use the **same** `SESSION_SECRET`, `PROVIDER_TOKEN_ENCRYPTION_KEY`,
  `WEBHOOK_SECRET_ENCRYPTION_KEY` and `VAULT_ENCRYPTION_KEY` — a new value logs everyone out or makes
  stored provider tokens / webhook secrets / Vault files unreadable.
  Copy `VAULT_ENCRYPTION_KEY` **exactly**: a lost or changed key makes every
  encrypted Vault file unreadable. Copy `VAULT_REQUIRE_ENCRYPTED` too once it
  is set on Render (after the Vault backfill).
- Keep `BASE_URL=https://hellomaal.com` (not the temporary DO URL).
- Never paste keys into chat, commits, or this repo (CLAUDE.md hard rule).

- [ ] **Database roles** (optional at this step, recommended): follow "Database roles"
      in `DEPLOY.md` so the new host starts on the app role. `npm run db:role-check`
      should print `OK`.

## Step 4 — Deploy and test on the temporary URL

DO gives the app a URL like `hellomaal-xxxxx.ondigitalocean.app`. Deploy, then check:

- [ ] Deploy log: the `migrate` pre-deploy job succeeds (it should report no new
      migrations — Render already applied them).
- [ ] `https://<temp-url>/health` → `"status":"healthy"`. Then
      `curl -H "Authorization: Bearer $HEALTH_CHECK_SECRET" https://<temp-url>/internal/health`
      → `db: true` and every integration `true` that is `true` on Render today.
      A `false` = a missing env var.
- [ ] **Latency check** — the whole point. In a browser console on the temp URL:
      ```js
      async function t(p){const a=[];for(let i=0;i<6;i++){const s=performance.now();await fetch(p,{cache:'no-store'});a.push(performance.now()-s)}return a.sort((x,y)=>x-y)[3]}
      [await t('/favicon.png?x='+Math.random()), await t('/health')]
      ```
      The two numbers should now be within ~10 ms of each other (on Render the
      gap is ~175 ms).
- [ ] **Load test** — run the k6 script against the temporary URL and record the
      numbers: [docs/deployment/load-test.md](deployment/load-test.md).
- [ ] Sign in with the **email code** (Google sign-in won't work on the temp URL —
      Google only allows registered redirect addresses; that's expected).
      Dashboard loads fast, balances and Maal Score show.
- [ ] Vault: open an existing document (R2 read) and upload a test file (R2 write).
- [ ] Worker logs show it started and is polling without errors.
- [ ] **Client IP check** (rate limiting + login lockout depend on it). See
      *Client IP behind DigitalOcean* below.

Both Render and DO are now connected to the same database. That's safe: the
worker leases each job, so two workers can't process the same one.

## Step 5 — Switch the domain

1. In DO → App → Settings → **Domains**, add `hellomaal.com` (primary) and
   `www.hellomaal.com`. DO shows the DNS records to create.
2. At your DNS provider, replace the Render records with DO's:
   - `www` → **CNAME** to the `…ondigitalocean.app` target DO shows.
   - Apex `hellomaal.com` → CNAME/ALIAS/"flattened" record to the same target,
     if your provider supports it (Cloudflare does). Otherwise follow DO's
     instructions for apex domains.
3. Wait for DO to show the domain as **Active** with a TLS certificate
   (usually minutes).
4. Check the live site: `https://hellomaal.com/health`, sign in with **Google**
   and with an email code, open the dashboard.

## Step 6 — Turn off duplicates on Render

Once hellomaal.com serves from DO:

- [ ] **Suspend** (don't delete) the Render **cron jobs** — otherwise backups
      verification/marker run twice a day.
- [ ] **Suspend** the Render **worker**.
- [ ] Leave the Render **web** service running but idle for ~1 week as a
      rollback target, then suspend it.

## Step 7 — Re-check third-party settings

The domain doesn't change, so most integrations need nothing. Verify anyway:

| Integration | Where | What to check |
|---|---|---|
| Google sign-in | Google Cloud Console → Credentials | Redirect URI `https://hellomaal.com/auth/google/callback` still listed |
| Stripe | Dashboard → Developers → Webhooks | Endpoint `https://hellomaal.com/billing/webhook`; **send a test event** and confirm 200 |
| cron-job.org | job list | Radar / digest / constants-drift URLs use hellomaal.com; next runs return 200 (202 for the digest) |

## Step 8 — Final checks and clean-up

- [ ] Re-measure the dashboard load (sign in, reload, time it). Target: under ~3 s.
- [ ] Re-run the [load test](deployment/load-test.md) on the live domain and fill in
      its results table. Then read the
      [scaling checklist](deployment/scaling-checklist.md): add a cache, CDN or
      replica only if a trigger there is met.
- [ ] Tick off the "Hosting move" section of the
      [security checklist](security/pre-launch-checklist.md#hosting-move) on the new host.
- [ ] Watch DO → App → **Insights** (CPU/memory) for a day; upsize the web
      instance if memory is close to the limit.
- [ ] After a quiet week: suspend/delete the Render services, and delete
      `render.yaml` in a follow-up PR.
- [ ] Update `CLAUDE.md` (Env vars section says "Render") and `DEPLOY.md`.

## Rollback

At any point before Render is deleted: point the DNS records back at Render
(TTL is 5 min), resume the Render worker and crons, and pause the DO app. No
data moves in either direction — both hosts use the same Neon database and R2
bucket — so rollback loses nothing.

## Client IP behind DigitalOcean

Set `ORIGIN_SECRET` after the temp URL checks in step 4 and before traffic moves.
With it, every request must come
through Cloudflare, and the rate limits, sign-in lockouts and the sign-in log
use the visitor address Cloudflare verified (`clientIP` in `lib/origin-lock.js`).
That works the same on Render and DigitalOcean.

Without it, production trusts one proxy (`trustProxySetting`), so the address is
the last `X-Forwarded-For` entry. A visitor can't forge that entry, but behind
DigitalOcean's edge it may be an address many people share, so one person's
failed sign-ins could slow others down. The server logs a warning at start-up
when `ORIGIN_SECRET` is missing in production.

Outside production the app trusts no forwarding headers. Never read
`X-Forwarded-For` or `do-connecting-ip` directly: use `clientIP(req)`.

**Check once it is set:** the temp URL answers 403 to everything except `/health`,
and the site through Cloudflare still works.

## Fallback for scheduled jobs

If App Platform in your account doesn't offer `SCHEDULED` jobs, run the two
backup scripts from a GitHub Actions workflow on the same UTC schedule
(`npm ci && npm run verify:backup`, with `DATABASE_URL` /
`BACKUP_RESTORE_DATABASE_URL` / `OPERATIONAL_ALERT_WEBHOOK_URL` as repository
secrets). Note this runs from GitHub's servers, outside Australia — acceptable
for a verification job, but worth knowing.

## Server access hardening (SSH)

Source: HEL-319. The 15 items below are the day-one checklist for any server
we run ourselves.

### On App Platform there is no SSH to harden

The plan above runs everything on App Platform, which gives us no server and
no SSH port: containers take traffic only on the HTTP port Cloudflare proxies,
and a shell is only through the DigitalOcean control panel or
`doctl apps console`, both behind the DigitalOcean account login. So the SSH
checklist scores **not applicable** for the web service and the jobs, and the
door it protects moves to the DigitalOcean account. Day-one checks for that:

- [ ] Two-factor sign-in on the DigitalOcean account, and on every team member.
- [ ] Team members: only people who need it; remove anyone who doesn't.
- [ ] API tokens: one per use (for example CI), scoped and with an expiry; no
      unused tokens. Keep them only in the place that uses them.
- [ ] Look at the account's security history after the cutover (logins and
      token creation), then every quarter with the review below.
- [ ] Quarterly review (same slot as the `authorized_keys` review below): team
      members, API tokens, and who can open `doctl apps console`.

### If we ever add a Droplet

Run all 15 before the server takes traffic. Keep a second SSH session open
while you change `/etc/ssh/sshd_config`, and test a new login before closing it
(`sudo sshd -t` checks the file first). Record the score in HEL-319 (or the
issue that adds the server): 12 or more of 15 is the bar, and each skipped item
needs a one-line reason.

**1. Authentication**

- [ ] Keys only: `PasswordAuthentication no` (and `KbdInteractiveAuthentication no`).
- [ ] No root login: `PermitRootLogin no`. DigitalOcean images start with root
      access, so create a sudo user with your key first.
- [ ] Modern keys: `ssh-keygen -t ed25519`.

**2. Who can log in**

- [ ] An explicit allow list: `AllowGroups ssh-users`.
- [ ] Fewer guesses per connection: `MaxAuthTries 3`.
- [ ] Drop idle handshakes: `LoginGraceTime 30`.

**3. Exposure**

- [ ] Not on the open internet: reach port 22 through a VPN or tunnel first
      (Tailscale or WireGuard), or no inbound port at all.
- [ ] Allow only known addresses at the firewall: a DigitalOcean Cloud
      Firewall rule, or `ufw allow from <ip> to any port 22`.
- [ ] Ban brute-forcers automatically: fail2ban (`fail2ban-client status sshd`).

**4. Crypto**

- [ ] Audit the algorithms and drop the weak ones: `ssh-audit <host>`.
- [ ] Unique host keys on cloned servers or snapshots:
      `dpkg-reconfigure openssh-server`.
- [ ] Two-factor for admins: TOTP through PAM (`libpam-google-authenticator`).

**5. Watch it**

- [ ] Review successful logins, not just failures: `journalctl -u ssh | grep Accepted`.
- [ ] Review `authorized_keys` every quarter for every user, and remove keys
      nobody owns.
- [ ] Alert on admin logins: a `pam_exec` script that posts to
      `OPERATIONAL_ALERT_WEBHOOK_URL`, or a log-based alert.

| Server | Score (of 15) | Skipped items and why | Checked on |
|---|---|---|---|
| App Platform web service and jobs | not applicable (no SSH) | see above | at cutover |
