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
| `http_req_duration{name:…}` | Each dashboard endpoint on its own line. Find the slow one here. |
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

### Local runs, 30 December 2026 (HEL-170)

Not a substitute for the table above: these show what a code change does, on one
machine, with the app and PostgreSQL 16 side by side. Same data, 5 users and
1 minute each time. The data is the sample member from `scripts/seed-local.js`
with its transactions repeated back over two years (1,032 in all). "Far database"
puts a proxy in front of PostgreSQL that adds 175 ms to each round trip, the
distance this page gives for the old hosting.

`/api/v1/score` and `/api/v1/goals` are the two slowest endpoints, close to a tie
in every run. The score was fixed because it has the highest p95 with the far
database and is the slowest on its own: it waited for the database 8 times in a
row, against 6 for goals. After working out the score, it saved an audit record
(4 waits) while it saved today's score and read the history (2 waits). Each side
is now 1 wait, which leaves 5 in all, two of them before the endpoint's own
queries start, as on every endpoint.

| Metric | Far database, before | Far database, after | Near database, before | Near database, after |
|---|---|---|---|---|
| `/api/v1/score`, one request alone | 1,420 ms | 895 ms | 26 ms | 21 ms |
| `/api/v1/score` median | 6,165 ms | 5,297 ms | 31 ms | 29 ms |
| `/api/v1/score` p95 | 6,477 ms | 5,664 ms | 62 ms | 62 ms |
| `dashboard_page_ms` median | 6.18 s | 5.99 s | 31 ms | 32 ms |
| `dashboard_page_ms` p95 | 6.48 s | 6.02 s | 65 ms | 65 ms |
| `http_req_failed` | 0% | 0% | 0% | 0% |

With the database close by, the change is within the noise between runs. With
it far away, the whole page barely moves, because the other endpoints still
queue for the 10 database connections. Median and p95 for the rest, far
database, before the change:

| Endpoint | Median | p95 |
|---|---|---|
| `/api/v1/goals` | 6,176 ms | 6,357 ms |
| `/api/v1/transactions` | 4,760 ms | 4,943 ms |
| `/api/v1/home-insights` | 4,639 ms | 4,927 ms |
| `/api/v1/wealth-summary` | 2,816 ms | 4,371 ms |
| `/api/v1/profile` | 1,954 ms | 3,884 ms |

`/api/v1/goals` is the slowest after the change (p95 6,014 ms).

### One request for Home, 30 December 2026 (HEL-171)

Same set-up and data as above, plus a few tags, splits and goals. Home used to
ask 37 times and now asks 17: `GET /api/v1/home` replaces 20 calls and shares
their reads. Statements are counted in the database driver, so they include the
two each request makes to check the session.

| Metric | Far database, before | Far database, after |
|---|---|---|
| API requests, one Home load | 37 | 17 |
| Statements, one Home load | 203 | 115 |
| Last API answer, one Home load in Chrome (3 loads) | 6.4–7.0 s | 4.0–4.7 s |
| The replaced calls, 5 users for 50 s, median | 10.76 s | 3.72 s |
| The replaced calls, 5 users for 50 s, p95 | 10.79 s | 3.75 s |
| `http_req_failed` | 0% | 0% |

With 4 ms added per round trip instead (roughly app and database in the same
city), the replaced calls went from a 135 ms median and 434 ms p95 to 70 ms and
132 ms, and one Home load from about 790 ms to 690 ms, most of it the browser.

`scripts/load/endpoints.mjs` now lists what Home calls today, so
`dashboard_page_ms` can't be compared with the HEL-170 table above.

Earlier measurements, for reference: about 175 ms per query round trip and a
23–28 s dashboard load before the query-count work (`docs/migration-digitalocean.md`),
and the per-request statement counts in `docs/dashboard-query-counts.md`.
