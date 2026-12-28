# Error monitoring with Sentry

HelloMaal reports server, worker and browser errors to Sentry. It is off
until `SENTRY_DSN` is set, and it works the same on Render, DigitalOcean and
locally.

## What is sent, and what never is

Every report goes through `shared/sentry-scrub.mjs` before it leaves the
server or the browser. The SDK's own collection (`dataCollection`, which
replaced `sendDefaultPii` in Sentry SDK v11) is switched off in full.

| Sent | Never sent |
| --- | --- |
| Error type and message, with emails, dollar amounts, decimals, runs of 4+ digits, quoted values and Postgres `Key (x)=(value)` details replaced | Request bodies, headers, cookies and query strings |
| Stack frames: file, function, line | Local variables and source lines |
| Route pattern (`POST /api/v1/goals/:id`), HTTP method, status | User id, name, email or IP address |
| Release (commit), environment, `service` (web, worker, browser), `phase` (startup, running) | Console breadcrumbs, click breadcrumbs, advisor chat text |
| OS, runtime and browser name and version (the browser's user agent, for release health) | Extra fields named like money or a person (amount, balance, account, name, email, message, …) |

Long text in an error (over 300 characters) is dropped, apart from a short
label before the first colon, because it is usually someone's words. A regex
cannot find people's names, which is why bodies and named fields are dropped
rather than cleaned. `test/sentry-scrub.test.js` and `test/monitoring.test.js`
check all of this, the second with the real SDK against a fake ingest server.

Which errors are reported:

- crashes and unhandled rejections in the web server and the worker, including
  a crash while the app loads (tagged `phase:startup`), sent before the process
  exits;
- errors that reach the Express error handler, except 4xx errors such as
  malformed JSON (their message can quote the request body);
- a failed background job (bank-feed imports), tagged with its job type;
- an error a route catches and logs with `safeError()`, when that request ends
  in a 5xx. A 4xx is never reported;
- errors in the React app (window errors and errors React catches).

Not covered yet: the EJS pages (login, sign-up, public site), performance
tracing and browser source maps (browser stacks show minified code).

## Set up (Mahmoud)

### 1. Create the organisation and choose the data region

Sign up on the free **Developer** plan: 5,000 errors a month, 1 user, 30-day
history, email alerts, 1 uptime monitor, 1 cron monitor.

Sentry asks for a data storage location when the organisation is created, and
it cannot be changed later. There is no Australian region.

| | US | EU (Frankfurt, Germany) |
| --- | --- | --- |
| Privacy law | US law | GDPR, closer to the Australian Privacy Principles |
| Features | Everything first | Same features today |
| Speed | No difference to the app: reports are sent in the background | Same |

Either way the data leaves Australia, so APP 8 (cross-border disclosure)
applies and the privacy policy should name the error-monitoring provider and
region. With the scrubbing above, a report holds code facts, not member data.
Recommendation: **EU**, for the stronger privacy regime at no cost.

### 2. Create one project

Platform **Node.js** (Express). The browser app uses the same DSN; reports are
told apart by the `service` tag. (For separate browser alerts later, create a
second project and set `SENTRY_BROWSER_DSN`.)

### 3. Project settings

- **Security & Privacy**: Data Scrubber on, Use Default Scrubbers on, Prevent
  Storing of IP Addresses on. Additional sensitive fields: `amount`,
  `balance`, `account`, `bsb`, `tfn`, `email`, `name`, `message`.
- **Client Keys (DSN)**: copy the DSN. If rate limiting is offered, set about
  300 events an hour so a loop cannot use up the month's quota at once. The
  server reports every repeat of an error, so a fault that hits that limit
  without a break would still use 5,000 events in about 17 hours.
- **Allowed Domains** (Inbound filters): `hellomaal.com`, `www.hellomaal.com`,
  `app.hellomaal.com`, so other sites cannot send reports with the public DSN.

### 4. Set the environment variable

Set `SENTRY_DSN` on the web service (Render today; DigitalOcean after the
move: App → Settings → App-Level Environment Variables, encrypted). The app
then also allows the Sentry ingest host in the browser's Content Security
Policy. `COMMIT_HASH` is already bound in `.do/app.yaml`; Render sets
`RENDER_GIT_COMMIT` itself.

### 5. Alerts (email)

Create these under **Alerts → Create Alert → Issues**:

1. **New error**: when a new issue is created → email me.
2. **Bad deploy**: when an event is captured, if the tag `phase` equals
   `startup` → email me, at most every 5 minutes. This is the crash that kills
   a new release while it loads (the Node ESM crash on Render, which nobody
   saw while the old release kept serving).
3. **Regression**: when an issue changes from resolved to unresolved → email
   me.

Also:

- **Uptime monitor** (one free): `https://hellomaal.com/health` (move it to
  `https://app.hellomaal.com/health` with the app), every minute.
- **DigitalOcean**: App → Settings → Alerts → turn on *Deployment failed*.
  Render and DigitalOcean both keep the old release serving when a new one
  fails its health check, so the uptime monitor stays green; alert 2 and this
  one catch it.

### 6. Release tracking (optional)

Each error already names its release (the commit hash). To also see which
commits went into each release, add to the GitHub repository:

- variables `SENTRY_ORG`, `SENTRY_PROJECT`, and for an EU organisation
  `SENTRY_URL` = `https://de.sentry.io`;
- secret `SENTRY_AUTH_TOKEN`: an organisation auth token (Settings → Auth
  Tokens).

`.github/workflows/sentry-release.yml` then creates the release on every push
to main. It is skipped until the variables are set and never blocks a merge.

## Check it works

After the DSN is set and the app has redeployed, any 5xx shows up in Sentry
within a minute. To send a test report without breaking anything, run in the
host's console (DigitalOcean: App → Console):

```sh
node -e "const m=require('./lib/monitoring'); m.init({service:'web'}); m.captureException(new Error('Sentry test from the console')); m.flush(5000).then(()=>console.log('sent'))"
```
