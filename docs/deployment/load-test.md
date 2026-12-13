# Load test for the hosting move

A small k6 test of the dashboard and bank-sync read endpoints (HEL-242). Run the
same test before and after the move and compare. It is a timing comparison at
light load, not a stress test. Every request is a GET.

Script: `scripts/load/dashboard.k6.js`. Endpoint list: `scripts/load/endpoints.mjs`.

## Before you run it

- Install k6 (`brew install k6`).
- Use a **test account** with realistic data. Never use a member's session.
- Sign in to the target site in a browser. In developer tools, open
  Application → Cookies and copy the session cookie as `name=value`.
  Treat it like a password: do not paste it into chat, a ticket or a commit.
- The defaults are 5 simulated users for 1 minute. Keep it that small on
  production; the pool has 10 database connections.

## Run

```bash
k6 run -e BASE_URL=https://<host> -e SESSION_COOKIE='<name>=<value>' scripts/load/dashboard.k6.js
```

Optional: `-e BANK_FEED_PROVIDER=<provider id>` adds the bank-feed status call,
`-e VUS=10` and `-e DURATION=2m` change the load.

## What to read in the output

| Metric | Meaning |
|---|---|
| `dashboard_page_ms` | Time for all dashboard calls together, as the browser makes them. The run fails if p95 is over 3 s. |
| `db_round_trip_ms` | `/health` time minus a static file. The app-to-database distance. About 175 ms before the move; a few ms expected after. |
| `http_req_duration{name:…}` | Each endpoint on its own. Find the slow one here. |
| `http_req_failed` | The run fails above 1%. |

## Results

Fill this in. The "before" column needs a run against the current host before DNS is switched.

| Metric (5 users, 1 minute) | Before (Singapore) | After (Sydney) |
|---|---|---|
| `db_round_trip_ms` median | | |
| `dashboard_page_ms` median | | |
| `dashboard_page_ms` p95 | | |
| Slowest endpoint and its p95 | | |
| `http_req_failed` | | |

Earlier measurements, for reference: about 175 ms per query round trip and a
23–28 s dashboard load before the query-count work (`docs/migration-digitalocean.md`),
and the per-request statement counts in `docs/dashboard-query-counts.md`.
