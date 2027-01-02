# Maal deployment guide

DigitalOcean App Platform (Sydney) runs the Node.js web service against PostgreSQL. In production the web service also runs the bank imports, while a bank feed is switched on. The app is named `hellomaal`; `.do/app.yaml` shows its shape. Use Node 24 as specified in `package.json` and `.nvmrc` (DigitalOcean reads `engines`).

## DigitalOcean app

Every merge to `main` deploys by itself. Change settings in the dashboard only: uploading `.do/app.yaml` could wipe the saved variables.

| Part | What it does |
| --- | --- |
| `migrate` job | Runs `npm run migrate` once, before each new version goes live |
| `web` service | `npm start`, with `/health` as its health check |

The React client in `public/app/` is committed, so DigitalOcean doesn't build it. Cloudflare sends each hostname to the app through the Worker in `infra/cloudflare/digitalocean-worker.mjs`; see `docs/migration-digitalocean.md`. The separate import worker (`npm run worker`) is optional: use it if imports ever need their own machine. It can run beside the web service.

## Web service environment

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Set to `production` by the blueprint |
| `DATABASE_URL` | PostgreSQL connection string from Neon. Once database roles are set up (below), this is the app role |
| `MIGRATION_DATABASE_URL` | Optional. Connection string for the owner role, used only by `npm run migrate`. Falls back to `DATABASE_URL` |
| `DB_APP_ROLE` | Optional. Name of the app role. When set, each migration run grants it row access to every table |
| `SESSION_SECRET` | Random secret for signing session cookies |
| `OTP_HMAC_KEY` | Optional. Key for hashing one-time sign-in codes; defaults to one derived from `SESSION_SECRET` (rotating either invalidates codes already sent) |
| `BASE_URL` | Canonical public HTTPS origin used by checkout and auth links |
| `PUBLIC_TERMS_LINKS` | Terms and privacy links show by default. Set to `0` to hide them and keep both pages out of search. |
| `APP_HOST` | Optional. Host that serves the signed-in app, e.g. `app.hellomaal.com`. Set it only after that hostname reaches this service; then app paths on the marketing host redirect there and public pages on it redirect back. Unset = one host for everything |
| `APP_SIGN_IN` | Optional. `on` lets the iPhone app log in (`lib/app-sign-in.js`). Any other value is off: `/login/iphone` answers 404 and app keys stop working |
| `MARKETING_HOST` | Optional. The public site's host, e.g. `hellomaal.com`. Defaults to `APP_HOST` without its first label |
| `ORIGIN_SECRET` | Optional shared secret for Cloudflare origin enforcement. An empty value leaves enforcement off |
| `VISITOR_IP_HEADER` | Optional. The header our Cloudflare Worker sets to the visitor's address, `X-Maal-Client-IP`. Use it if DigitalOcean's own Cloudflare replaces `CF-Connecting-IP`. Set it only while the Worker sets that header, or visitors could forge their address. Unset = `CF-Connecting-IP` |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional. Cloudflare Turnstile widget keys. With both set, email sign-up (`/signup`, `/signup/email-code`, `/api/auth/signup`) needs a passing check. Unset leaves it off. If Cloudflare can't be reached the sign-up goes ahead with a log line |
| `DISPOSABLE_EMAIL_DOMAINS` | Optional. Comma-separated extra throwaway-inbox domains to refuse at sign-up, on top of the list in `lib/disposable-email.js` |
| `PORT` | Assigned by DigitalOcean |
| `RESEND_API_KEY` | Sends transactional email through Resend |
| `EMAIL_FROM` | Verified sender address for signup, password reset and other transactional email |
| `FEEDBACK_EMAIL` | Team inbox for in-app feedback and support notifications. Set this to the team feedback alias. If unset, the app saves submissions to the database and skips the notification email |
| `LOGO_DEV_PUBLISHABLE_KEY` | Optional. logo.dev **publishable** key (`pk_`; its image service does not accept the secret `sk_` key). The server fetches each logo once, stores it in `logo_cache` and serves it from `/api/v1/logos`, so browsers never call logo.dev. Unset = no logos, screens show category icons. Leave the key's domain restriction off: requests come from the server, not a browser. Optional `LOGO_DEV_DAILY_CAP` (default 1000) caps calls per UTC day; the daily count is in `logo_api_usage` |
| `BANKFEED_A_ENABLED`, `BANKFEED_A_BASE_URL`, `BANKFEED_A_CLIENT_ID`, `BANKFEED_A_CLIENT_SECRET` | Sandbox bank feed A. Off unless `BANKFEED_A_ENABLED` is exactly `true`. Set on the web service, and on the import worker if you run one. No defaults: every URL comes from env. Before removing the keys, disconnect every connected member: without them consents can't be withdrawn, so Disconnect, Reset and Delete account stop with an error |
| `BANKFEED_A_WEBHOOK_SECRET` | The Base64 signing secret the provider shows when you register the webhook `<app host>/bank-feeds/bankfeed-a/webhook`. Unset = webhooks are answered 503 and only the daily refresh imports new data. Web service only |
| `BANKFEED_TEST_EMAILS` | Comma-separated allow-list of test account emails that may use the bank feed. Empty means nobody. Optional `BANKFEED_REDIRECT_BASE_URL` overrides `BASE_URL` for the callback address |
| `SNAPTRADE_ENABLED`, `SNAPTRADE_CLIENT_ID`, `SNAPTRADE_CONSUMER_KEY` | Share trading accounts through SnapTrade. Off unless `SNAPTRADE_ENABLED` is exactly `true`. The client id and consumer key come from a SnapTrade **Commercial** API key (a Personal key only reads its owner's accounts). Also needs `PROVIDER_TOKEN_ENCRYPTION_KEY`. Before removing the keys, disconnect every connected member: without them SnapTrade can't be told to delete what it holds, so Disconnect, Reset and Delete account stop with an error |
| `SNAPTRADE_TEST_EMAILS` | Comma-separated account emails that may connect share accounts. Empty means nobody |
| `SNAPTRADE_BROKERS` | Which brokers members can pick. Unset = `commsec,stake,interactive-brokers,all`: those three first, then every other broker and exchange SnapTrade can connect for our key. Leave out `all` to offer only the ones named. Add `sandbox` for SnapTrade's practice broker, for tests. CommSec's terms forbid sharing its password, so members read a warning before they connect it |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Membership checkout and webhook verification when Stripe is enabled |
| `APP_STORE_BILLING` | Optional. `on` lets members buy the membership inside the iPhone app through Apple (`services/app-store.js`). Any other value is off: the app shows no buying. People who already bought keep their membership and renewals still count, as long as `APP_STORE_APPLE_ID` stays set |
| `APP_STORE_APPLE_ID` | The app's number in App Store Connect (App Information → Apple ID). Without it only test purchases by `APP_STORE_SANDBOX_EMAILS` work |
| `APP_STORE_SANDBOX_EMAILS` | Optional. Comma-separated account emails whose free Apple test purchases count: our testers and the account given to Apple's app reviewer. Everyone else's are refused |
| `APP_STORE_BUNDLE_ID` | Optional. The iPhone app's bundle id; default `com.hellomaal.app` |
| `AI_UNLIMITED_EMAILS` | Optional. Comma-separated account emails with no monthly Ask HelloMaal message cap. Use is still counted, and plan, paywall, other feature limits and request rate limits don't change. Keep real emails out of the repo |
| `TRIAL_ADVISOR_MESSAGES` | Optional. Ask HelloMaal messages a month during the 14-day free trial; default 25, never above the member allowance. Other trial limits match membership |
| `ANTHROPIC_PAUSE_MS` | Optional. How long the gateway skips Claude after Anthropic reports that the spend limit or credit balance is used up; default 600000 (10 minutes). Answers and fact-checks go to the Azure strong deployment meanwhile, and `/internal/health` shows `anthropicPaused: true` |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_REASONER_MODEL` | Claude, the main AI provider. Set both: without the model name Ask HelloMaal is written by Azure alone, with no fallback |
| `ANTHROPIC_CHEAP_MODEL` | Optional. The Claude model for small background jobs (what the advisor remembers, figures from documents, budget, forecast and will wording, the constants check); default `claude-haiku-5-5`. Azure's cheap deployment is the fallback |
| `ANTHROPIC_EVAL_API_KEY`, `ANTHROPIC_JUDGE_MODEL` | Optional, and not for the live app: only where the eval harness runs (`evals/harness`). The key the judge uses, so eval spend has its own limit; without it the judge uses `ANTHROPIC_API_KEY`. The judge model defaults to claude-opus-5-6. On GitHub the key is the `ANTHROPIC_EVAL_API_KEY` Actions secret, which `.github/workflows/eval-harness.yml` also uses to write the answers it marks |
| `AI_DAILY_CAPS_USD` | Optional. Daily AI spend cap per feature in US dollars, e.g. `advisor=10, research=5`. Unset, or a feature left out, means no cap; `0` switches that feature's AI off. Features: `advisor`, `advisor_memory`, `research`, `radar`, `market_brief`, `document_figures`, `budget_wording`, `forecast_summary`, `will_wording`, `constants_check`, `weekly_recap`, `evals` (the eval harness's judge, only where it is run), `other`. An alert opens at 80% and at 100% |
| `WEEKLY_RECAP_AI` | Optional. How the words of the weekly recap are written. `live` (the default) asks Claude overnight with one normal call per member. `batch` sends the same requests as Message Batches at half price; zero data retention does not cover batches, so choose it only without that. `off`, or any other value, shows the rule-written words. Both need `ANTHROPIC_API_KEY`; before removing the key, set `off` and wait a day, so batches already sent are collected and deleted. `WEEKLY_RECAP_SCHEDULE=on` runs the schedule outside production; the model is `ANTHROPIC_CHEAP_MODEL` |
| `AI_PRICES_USD` | Optional. Model prices in US dollars per million tokens as `model=input/output` or `model=input/output/cached input`, separated by commas. Needed for every Azure model that a capped feature uses, because only Claude prices are built in |
| `TWELVE_DATA_API_KEY` | Optional. Twelve Data key for share prices and daily price history. On its own it changes nothing: `node scripts/check-twelvedata.js` on the host says what the plan covers |
| `TWELVE_DATA_ENABLED` | Optional. `true` puts Twelve Data ahead of Finnhub (prices) and Financial Datasets (price history); they fill in when it has no answer. Its free plan is for internal use only, so before members see these prices the account needs Venture or higher, plus the ASX add-on for ASX prices |
| `TWELVE_DATA_PER_MINUTE`, `TWELVE_DATA_PER_DAY` | Optional. Calls allowed, default 8 and 800 (the free plan). On a paid plan set the plan's per-minute credits, and `0` for no daily limit |
| `EXA_API_KEY` | Web grounding for research and radar when enabled |
| `ADVISOR_ANALYTICS_PROJECT_ID` | Advisor analytics project ID (vendor named in the private Operating Manual). Unset = off. Member and conversation IDs are keyed hashes. Message and reply text are sent de-identified, and only for members who opted in to AI improvement and have no bank data (reply text is also withheld when Vault documents were used); everyone else is metadata only |
| `ADVISOR_TRAINING_PAIRS` | Optional. `1` keeps fact-checked advisor answers from members who opted in to AI improvement (no bank data, no Vault documents) as de-identified training pairs in `advisor_training_pairs`. Unset = off. See `docs/advisor-training-data.md` |
| `ADVISOR_ANALYTICS_ID_KEY` | Optional. Key for the hashed analytics ids; defaults to one derived from `SESSION_SECRET` (rotating either changes the ids) |
| `NODE_OPTIONS` | `--max-old-space-size=1536` on a 2 GB instance (about 75% of RAM). Without it Node caps its heap near 1 GB whatever the plan size. `npm start` passes the same flag |
| `MEMORY_WATCHDOG_MB` | Optional. Heap size that triggers the `[memory]` log of in-flight request paths; default 600 |
| `VAULT_QUOTA_MB` | Optional. Total Vault storage per user in MB; default 500 |
| `SENTRY_DSN` | Optional. Turns on error monitoring for the server, the worker and the browser app. Unset = off. See [docs/monitoring-sentry.md](docs/monitoring-sentry.md) |
| `SENTRY_BROWSER_DSN` | Optional. A separate DSN for the browser app; defaults to `SENTRY_DSN` |
| `SENTRY_ENVIRONMENT` | Optional. Environment name on error reports; defaults to `NODE_ENV` |
| `SENTRY_RELEASE` | Optional. Release name on error reports; defaults to the host's commit hash (`COMMIT_HASH` on DigitalOcean, set in `.do/app.yaml`) |
| `ADVISOR_ANALYTICS_ENDPOINT` | Optional. Analytics API base; unset uses the SDK default. The three older vendor-named variables are still read as a fallback until Render is renamed |

Set environment values in DigitalOcean, under App-Level Environment Variables, with Encrypt ticked on secrets. `MIGRATION_DATABASE_URL` and `DB_APP_ROLE` go on the `migrate` job only. Check for a stray space or quote mark: a value pasted in bulk can change. Keep credentials out of the repository. See the private Maal Operating Manual for account access and operating costs.

## Enable Cloudflare origin enforcement

1. Generate and store an origin secret privately. In Cloudflare, add a Modify
   Request Header rule for the proxied app hostnames and set
   `X-Maal-Origin-Secret` to that value. Use a **set** operation so it replaces
   any value a client submitted. In the same rule, set `X-Maal-Host` to the
   dynamic value `http.host`. Behind Cloudflare, DigitalOcean receives its own
   `*.ondigitalocean.app` hostname, so this header is how the app tells
   `app.hellomaal.com` from `hellomaal.com` (`APP_HOST`). The app trusts it only
   when the origin secret matches. Don't add an Origin Rule that overrides the
   Host header, and don't add the proxied domains in App Platform. All browser, webhook, callback and cron
   traffic should use the proxied public hostname.
2. Set `ORIGIN_SECRET` to the same value on the web service after the
   Cloudflare rule is active. Keep it unset while the rule is being prepared.
3. Check the public site, sign-in and integrations, and `GET /health` on the
   `*.ondigitalocean.app` address (it answers 404 on the public hostnames). The origin
   accepts direct GET and HEAD health checks for the host. Other requests
   require the verified header. Rate limits use Cloudflare's visitor address
   when the header is verified and the address is valid.
4. If requests start answering 403, fix the Cloudflare rule so the two values
   match again. Don't unset `ORIGIN_SECRET`: the app then ignores `X-Maal-Host`
   and can no longer tell the app, the public site and admin apart.

## Deploy and verify

For an authorised release, commit the verified source and any generated client bundle, then merge the reviewed pull request to `main`. DigitalOcean deploys automatically. Check the `migrate` job's log, then confirm `/health` on the `*.ondigitalocean.app` address returns HTTP 200 and `status: healthy`. Check the landing page and any affected routes. A failed build leaves the previous version serving, so confirm the deployed commit on DigitalOcean's Activity page or verify a release-specific change on the live site before reporting the build complete.

### Moving the app to app.hellomaal.com

`lib/host-split.js` lists which paths are public (the homepage, pricing, legal
pages, the waitlist) and which belong to the app (everything else).
`/internal/*`, `/billing/webhook` and `/bank-feeds/bankfeed-a/webhook` answer on every host, so cron-job.org and
Stripe keep working during the move. `/health` answers 404 on the public
hostnames (app, apex, www) once `APP_HOST` is set; the platform's own probe
reaches the service on its internal or `*.ondigitalocean.app`
address, and uptime monitors use `/internal/health` with `HEALTH_CHECK_SECRET`.
`/admin` moves to its own host with `ADMIN_HOST=admin.hellomaal.com` (and
optionally `ADMIN_ALLOWED_IPS`); everywhere else it answers 404. With `APP_HOST`
set, the admin host opens `/admin` at `/` and answers 404 for everything else.

App pages have no `/app` prefix on the app host: `app.hellomaal.com/goals`, and
`app.hellomaal.com/` for Home. Old `/app/...` links redirect. The code keeps its
internal `/app/...` paths (`lib/app-urls.js`, `client/src/lib/app-url.ts`).

1. In Cloudflare, add `app.hellomaal.com` as a proxied CNAME to the app's
   `*.ondigitalocean.app` address (SSL Full (strict)), with the origin secret
   and `X-Maal-Host` rule covering it. Check it serves over HTTPS. `APP_HOST`
   needs `ORIGIN_SECRET` on, or the app only sees DigitalOcean's hostname.
2. In Google Cloud Console, add `https://app.hellomaal.com/auth/google/callback`
   as a redirect URI. Keep the old one until step 5.
3. Set `BASE_URL=https://app.hellomaal.com` (auth, billing and email links), and
   `BANKFEED_REDIRECT_BASE_URL` if a bank feed callback is registered elsewhere.
4. Set `APP_HOST=app.hellomaal.com` and `MARKETING_HOST` to the public host
   that serves the site (`hellomaal.com`, or `www.hellomaal.com` while the apex
   still redirects to www). Deploy in a quiet window. The session cookie is
   host-only, so members sign in once more.
5. Check: `hellomaal.com/login` lands on `app.hellomaal.com/login`, Google and
   email-code sign-in work, `app.hellomaal.com/pricing` goes back to the public
   site, and a Stripe test event still returns 200. Then remove the old Google
   redirect URI.

Rollback: unset `APP_HOST` and set `BASE_URL` back. Members sign in once more.

### Production session cookie

The HTTPS site uses `__Host-maal.sid` with `Secure`, `Path=/` and no domain
attribute. Deploy the rename in a quiet window. Existing members will sign in
once more. If the parked app-subdomain work resumes, plan for independent
host-only cookies. Continue to use the default cookie on local HTTP.

## Database roles

The app should not connect as the database owner. With two roles, a SQL
injection or a leaked app connection string can read and write rows but cannot
create, alter, drop or empty tables, or manage roles.

| Role | Connection string | Used by | Can do |
| --- | --- | --- | --- |
| Owner | `MIGRATION_DATABASE_URL` | `npm run migrate` only | Everything, including schema changes |
| App | `DATABASE_URL` | Web app, import worker, scheduled jobs | Read and write rows |

Until this is set up, everything uses the single `DATABASE_URL` and behaves as before.

**Check the current state** (read-only; prints no connection details):

```bash
npm run db:role-check
```

The web service also logs one `[db-role]` warning at start-up in production while the app role can change the schema.

**Set-up, once per environment.** Do it in a quiet period; step 5 restarts the app.

1. Make a long random password on your own computer, for example
   `openssl rand -base64 33 | tr -d '/+='`, and save it in the password manager
   as "Neon maal_app". Don't paste it in a chat, a ticket or a file in the repo.
2. Create the app role **with SQL**, in the Neon SQL editor, on the production
   branch and database, signed in as the owner. Neon gives roles made in its
   console or API administrator membership (`neon_superuser`); a role made with
   SQL starts with no extra powers.

   ```sql
   CREATE ROLE maal_app LOGIN PASSWORD '<the password from step 1>';
   ```

   Its connection string is the owner's string with the user name and password
   swapped (keep the same host, including `-pooler` if the owner string has it,
   and the same `?sslmode=...`).
3. On the host, add two variables and leave `DATABASE_URL` as it is for now:
   - `MIGRATION_DATABASE_URL` = the **current** (owner) connection string
   - `DB_APP_ROLE` = `maal_app`

   They go on the `migrate` pre-deploy job only (`.do/app.yaml`).
4. Deploy once and check the `migrate` job's log shows `App role privileges applied.`
   That step grants the app role row access to every table, and to tables that
   later migrations create.
5. Change `DATABASE_URL` on the web service, worker and crons to the **app
   role's** connection string, and deploy.
6. Check: the start-up log no longer has a `[db-role]` warning; `npm run
   db:role-check` in the host shell prints `OK`; `/health` is healthy; sign in
   and load the dashboard.

**Rollback:** set `DATABASE_URL` back to the owner connection string and deploy.
Nothing else changes. To remove the role later, as the owner:
`REASSIGN OWNED BY maal_app TO <owner>; DROP OWNED BY maal_app; DROP ROLE maal_app;`

Notes:

- Every migration must still run as the owner. A table created by any other role would not be covered by the default grants.
- The app role cannot write the `_migrations` ledger.
- The app role can read `erasure_log` but not write it. Only `hellomaal_begin_erasure()` adds a row, so the erasure switch for the protected audit tables is a real privilege boundary once the app is on its own role.
- `BACKUP_RESTORE_DATABASE_URL` points at the separate restore target and is unchanged.
- Moving hosts (Render to DigitalOcean): copy the app role's `DATABASE_URL` and the owner's `MIGRATION_DATABASE_URL` as they are. The role lives in Neon, not on the host, so nothing in the database changes.

## Local development

Use a disposable local PostgreSQL database for migrations and sandbox credentials for integrations. Set `DATABASE_URL`, `SESSION_SECRET`, and `BASE_URL` in your shell.

```bash
npm ci --ignore-scripts
npm run migrate
npm run build:client
npm run dev
```

`npm run build:client` installs the client dependencies before building.

For a database-free preview with mock data, run `node scripts/preview-static.js`.

## Object storage for Vault (Cloudflare R2 / S3)

Vault stores uploaded documents as raw `bytea` in Postgres **by default**. That
works, but every upload/download pushes the full file through Neon and counts
against its transfer allowance. Setting the required `STORAGE_*` env vars switches
Vault to S3-compatible object storage (Cloudflare R2 recommended — zero egress).

`GET /health` reports `objectStorage: true` when storage is configured
(`services/storage.js` `isConfigured()`):

| Variable | Example | Notes |
|----------|---------|-------|
| `STORAGE_ENDPOINT` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` | R2 account endpoint |
| `STORAGE_BUCKET` | `maal-vault` | Keep the bucket **private** |
| `STORAGE_ACCESS_KEY_ID` | *(from R2 token)* | Use an **Account** API token, scoped to the bucket, Object Read & Write |
| `STORAGE_SECRET_ACCESS_KEY` | *(from R2 token)* | Shown once at token creation |
| `STORAGE_REGION` | `auto` | Optional, defaults to `auto`. Set the actual region for AWS S3. |
| `VAULT_ENCRYPTION_KEY` | *(32+ random characters, e.g. `openssl rand -base64 32`)* | **Required in production** (HEL-311). Files are encrypted in the app (AES-256-GCM) before upload, so the bucket only holds ciphertext. Without it, production refuses Vault uploads rather than store them in the clear. Keep a copy in the password manager: lose it and the files can't be opened. |
| `VAULT_ENCRYPTION_KEY_PREVIOUS` | *(the old key)* | Only while rotating: lets files written under the old key still open. |
| `VAULT_REQUIRE_ENCRYPTED` | `1` | Set once `scripts/encrypt-vault-objects.js` reports `toEncrypt: 0`. Plain objects are then refused, so a leaked bucket token can't swap a member's file for another. |

Notes:
- **Encryption and rotation.** `GET /internal/health` reports `vaultEncryption`.
  Objects stored before HEL-311 are plain and still open. To encrypt them, or to
  re-encrypt after a rotation (new key in `VAULT_ENCRYPTION_KEY`, old one in
  `VAULT_ENCRYPTION_KEY_PREVIOUS`), run on the host:
  `node scripts/encrypt-vault-objects.js` (dry run: counts only), then the same
  with `--apply`. Remove `VAULT_ENCRYPTION_KEY_PREVIOUS` once it reports
  `toEncrypt: 0`.
- **Bucket location.** R2 has no Australian jurisdiction, only the best-effort
  Oceania location hint, which can only be set when the bucket is created
  (`wrangler r2 bucket create <name> --location oc`, or Location → Oceania in
  the dashboard). DigitalOcean Spaces `syd1` keeps the data in Sydney and works
  with the same `STORAGE_*` variables
  (`STORAGE_ENDPOINT=https://syd1.digitaloceanspaces.com`, `STORAGE_REGION=syd1`).
- **Privacy.** Keep the bucket private: no public access, no r2.dev URL, no
  custom domain. Members download through `GET /api/v1/vault/:id`, which checks
  the session and ownership and sends `Cache-Control: private, no-store`; the
  app never hands out bucket URLs.
- **Coexistence is automatic.** Existing `bytea`-stored files keep working; only
  *new* uploads go to object storage (`db/vault.js` reads by `storage_key` else
  `content`). No backfill needed.
- **Fail-safe fallback.** If required variables are missing, `isConfigured()` returns
  false and Vault silently reverts to `bytea` — a misconfig won't break uploads.
  If uploads start failing *after* you set the vars, suspect a bad
  credential/endpoint/bucket, not the fallback.
- Set the vars on the **`app`** service (it serves uploads/downloads). Add them to
  the worker only if it touches Vault files. Prefer a **no-expiry** token (or a
  rotation reminder) — an expired token silently drops back to `bytea`.

---

## Migration gotchas

`migrate.js` loads **every `*.js` file** in `migrations/` (`.filter(f => f.endsWith('.js'))`),
runs each once, and records it in the `_migrations` table. Two traps have bitten
real deploys:

1. **Duplicate migration files fail (or bloat) deploys.** macOS/iCloud creates
   "conflicted copy" duplicates like `1756200000000_build9_extensibility 3.js`.
   `migrate.js` treats each as a *separate* migration and runs it. If a migration
   is idempotent (`CREATE ... IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP TRIGGER
   IF EXISTS`) the duplicate is a harmless no-op — but a non-idempotent copy will
   **fail the whole deploy**. These duplicates are now blocked by `.gitignore`
   (`* [0-9].*`). To find any that slipped in: `git ls-files | grep -E ' [0-9]+\.'`.

2. **`ON CONFLICT DO UPDATE` referencing `EXCLUDED.<col>` for a column not in the
   INSERT's column list** raises `column excluded.<col> does not exist` — and it's
   a *plan-time* error, so it fails even when no conflict occurs. This blocked
   every deploy after the canonical-wealth backfill until fixed (the `holdings`
   upsert was setting ownership columns that live on `ownership_interests`, not
   `holdings`). Lesson: an `EXCLUDED.x` reference is only valid when `x` is one of
   the inserted columns.

**Verifying a deploy actually applied the migrations** (not just that the app is
up — a failed migration keeps the *previous* build serving):
```sql
SELECT name, applied_at FROM _migrations ORDER BY applied_at DESC LIMIT 20;
```
Confirm the expected migrations are present, with recent `applied_at`, and that
there are **no** duplicate `..._name 2` / `..._name 3` rows.

## Enable knowledge search on a metadata-only database

Run `CREATE EXTENSION IF NOT EXISTS vector;` as a database role with extension
permissions. Then run `npm run migrate` against that database. If the migration
runner already recorded the restoration migration during a plain Postgres deploy,
run its idempotent upgrade explicitly from the repository root with the same
database connection settings:

```sh
node - <<'NODE'
require('dotenv').config();
const pool = require('./db/pool');
const { up } = require('./migrations/1757420000000_knowledge_embedding_upgrade');

async function restore() {
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await up(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}
restore().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
NODE
```

After the column and index are present, run `node scripts/ingest-knowledge.js`
with the configured embedding credentials to populate the vectors. The ingestion
upserts existing chunks by article slug and chunk index.

## AU library (official pages for the advisor)

The advisor also searches a library of official Australian pages (ATO,
Services Australia, Moneysmart, state revenue offices). The reading list is
`lib/au-library-sources.js`; pages live in `au_library_pages` and their text in
`knowledge_chunks` (source `au-library`). Only `*.gov.au` addresses are fetched.
After the `au_library_pages` migration is live, on the host:

```bash
node scripts/refresh-au-library.js --dry-run   # fetch only: which pages load, nothing written
node scripts/refresh-au-library.js             # fetch, embed changed pages, skip unchanged ones
node scripts/refresh-au-library.js --report    # counts, and pages that failed or moved (404)
```

It needs `DATABASE_URL` and the Azure embedding variables. A full first run is
about 300 to 500 pages and well under a dollar of embeddings; later runs only
embed pages whose text changed. A page that returns 404 is marked `gone` and
its chunks are removed, so check `--report` after each run and fix moved
addresses in the reading list.

The web server refreshes the library by itself in production (when the Azure
embedding variables are set): about 10 minutes after start-up if the library is
empty, then whenever the last check is a week old, and on 1 July, 20 March and
20 September (Sydney time). Only one instance refreshes at a time. When a page
behind a reviewed constant changes, the constants drift check runs against the
library's copy and logs `[constants-audit]` lines for a person to review. Set
`AU_LIBRARY_REFRESH=off` to stop the schedule.

Many federal sites (ATO, Services Australia, Moneysmart) answer HTTP 403 to
hosting providers' addresses, and some state pages need a browser to show
text. The refresh reads those pages from Exa's copy instead (one batched
`/contents` request, copies up to a week old, needs `EXA_API_KEY`). The source
link still points at the official address. Output marks them `(copy)` and ends
with `read N of M refused pages from Exa's copy`.

When the library has no page for a question about something recent (a new
rule, a budget measure), the advisor searches official `*.gov.au` sites through
Exa (`EXA_API_KEY`) and labels those results as a live, unreviewed search. It
does the same when its drafted answer says it can't confirm a rule or figure,
then writes the answer again, so those answers take longer (one search of up to
6 seconds and a second draft). Set `ADVISOR_WEB_FALLBACK=off` to turn both off.

## Internal cron endpoints (`/internal/*`)

External schedulers call `/internal/radar/run`,
`/internal/digest/run`, `/internal/constants/drift` (secret `RADAR_CRON_SECRET`)
and `/internal/ingest-knowledge` (secret `INGEST_SECRET`).

`/internal/digest/run` answers `202` straight away and works in the background.
`{"started":false}` means one was already running or waiting to try again. Look for
`[daily-sweep] finished` in the web service's log for the counts. It is safe to
call again the same day: a member gets the daily summary once per Sydney day.
A sweep that a deploy or crash cuts short carries on by itself, usually 2 to 10
minutes after the next server starts, and one with failures tries again. After
eight tries (about an hour) any members who still fail are reported to Sentry
and the day ends. The job (`daily_sweep` in `background_jobs`) is marked `dead`,
which the admin dashboard counts, if no summary could be sent, a step kept
crashing, or no server was up to run it within 12 hours.

Send the secret as a header: `Authorization: Bearer <secret>`. The old `?token=`
query form is refused. `CRON_ALLOW_QUERY_TOKEN=true` re-enables it temporarily
for a legacy scheduler, and each such use logs `[cron] DEPRECATED ... ?token=`
(path only, never the value). Remove that variable once the scheduler is fixed.

## Health and admin off the public site

- `GET /health` is public and only says `{"status":"healthy"}` (200) or
  `{"status":"unhealthy"}` (503). DigitalOcean's health check uses it. It answers 404 on the public hostnames, so uptime monitors use the next one.
- `GET /internal/health` gives the database and integration flags. Send
  `Authorization: Bearer <HEALTH_CHECK_SECRET>`; without it the route answers 404.
  Unset `HEALTH_CHECK_SECRET` turns it off.
- `/admin` can be limited to its own host and to known IPs. Set `ADMIN_HOST`
  (e.g. `admin.hellomaal.com`, a CNAME to the same service) and
  `ADMIN_ALLOWED_IPS` (comma-separated). Anything else gets 404. Both are off
  until set, so add the DNS record and the custom domain first.
- **`/admin` is closed in production until Cloudflare Access is set up.** It
  answers 404 unless `CF_ACCESS_TEAM_DOMAIN` (e.g.
  `hellomaal.cloudflareaccess.com`), `CF_ACCESS_AUD` (the application's
  Audience tag) and `ADMIN_EMAILS` (comma-separated) are all set, so a missing
  variable never leaves the password as the only lock. It is also closed, in every
  environment, without `ADMIN_PASSWORD`. A closed `/admin` shows the site's
  normal 404 page; the server log says which variable is missing. Set it up in this order:
  1. Zero Trust → Access controls → Applications: a self-hosted application for
     `admin.hellomaal.com` (no path), one Allow policy listing your emails, and
     multi-factor authentication required. The `admin` DNS record must be Proxied.
  2. Set the three variables. 3. Deploy this version.
- The app checks the `Cf-Access-Jwt-Assertion` token on every `/admin` request
  (`lib/cf-access.js`: signature against the team's published keys, audience,
  issuer, expiry, email). `ADMIN_PASSWORD` is a second lock after it: use 24 or
  more random characters. Five tries per 15 minutes; no HTTP Basic.
- Admin sessions (`lib/admin-session.js`) belong to the person Access signed in
  and end after 15 idle minutes or 8 hours. Sign out also ends the Access
  session. Every sign-in, view, export and invite is recorded with the person's
  email and shown under "Admin activity". `ADMIN_EMAILS` get an email for each
  password attempt.

## Cross-site request protection

`lib/security-headers.js` refuses POST/PUT/PATCH/DELETE that carry the session
cookie unless the request is provably same-origin (Sec-Fetch-Site, else Origin,
else Referer must match the app host or `BASE_URL`). Requests without a session
cookie (Stripe and estate provider webhooks, which verify their
own signatures) are unaffected. Password sign-in (`/login`, `/api/auth/login`)
and email code verification (`/verify-email`) require same-origin evidence even
without a session cookie. They accept `Sec-Fetch-Site: same-origin` or an exact
scheme, host and port match from Origin (or Referer if Origin is absent).
The few GETs that act (such as `/api/v1/data-export`) also refuse
cross-site navigations.
