# Scaling checklist: what to add, and when

A staged list for the hosting move and after (HEL-242). The rule: stay on the
simplest stage that meets the numbers, and add the next piece only when a
trigger below is met. Each piece adds cost and a new way to fail.

Checked against `main` on 14 December 2026.

## Where Maal is today

| Stage | Piece | Status | Evidence |
|---|---|---|---|
| 1 | One app server | In place | One Express web service (`server.js`, `npm start`). |
| 2 | Separate database | In place | PostgreSQL in Sydney, one shared pool of 10 connections (`db/pool.js`). Sessions are in the database, so the web service holds no state. |
| 3 | Load balancer, more than one web instance | Not needed yet | The platform routes traffic. See "Before adding a second web instance". |
| 4 | Cache | Browser cache only | Hashed bundle files and fonts are served `immutable` for a year (`lib/static-assets.js`). No server-side cache and no Redis. |
| 5 | Queue and background worker | In place | `background_jobs` table with leases, retries, backoff and idempotency keys (`db/background-jobs.js`), run by `npm run worker`. Bank-feed imports already go through it. |
| 6 | CDN | Not in place | Static files are served by the app. Vault files are in object storage. |
| 7 | Read replicas, then shards | Not in place | One primary database. |

After the move, stages 1, 2 and 5 are all that is planned: one web service, the
worker, a pre-deploy migration and scheduled jobs (`docs/deployment/sydney-app-platform.yaml`).

## When to add the next piece

Measure first with the [load test](load-test.md) and the host's CPU and memory graphs.

| Add | Only when | First try |
|---|---|---|
| Server-side cache for dashboard reads | `dashboard_page_ms` p95 stays over 3 s after the move, and one endpoint dominates | Fewer queries (`docs/dashboard-query-counts.md`), an index, then a short per-user in-process cache. Redis only once there is more than one web instance. |
| Second web instance | CPU is over about 70% for long periods, or memory is near the limit after upsizing once | A larger instance. |
| CDN for the bundle and images | Many members outside Australia, or static files are a visible share of page load | Nothing: with the app in Sydney and a year-long browser cache, most members are already close. |
| More worker capacity | Queued import jobs wait minutes at busy times | A second worker. The lease design already allows it. |
| Read replica | The primary's CPU is high from reads, after indexes and caching | Query and index work (`fix-slow-queries`). |
| Shards | Not on any realistic horizon | — |

## Before adding a second web instance

One thing in the app is per-instance today and would change behaviour:
**rate limits** (`lib/rate-limiters.js`) count in memory. With two instances
each member gets up to double the limit. They need a shared store first.

Sessions, jobs, the Stripe event claim and the advisor memory debounce are
already in the database and are safe.

## Symptom to first check

| Symptom | Check first | Then |
|---|---|---|
| Dashboard is slow | `db_round_trip_ms`: is the app next to the database? | Per-endpoint timings in the load test; statement counts with `MAAL_QUERY_METRICS=1` in development. |
| One endpoint is slow | Its query plan and indexes | A short per-user cache. |
| Duplicate bank-feed rows or double processing | The job's idempotency key and the import's upsert key | `docs/architecture.md`, "Consistency and idempotency". |
| A payment event handled twice | `stripe_webhook_events` | Same section. |
| Imports are late | Queue depth and failed jobs in `background_jobs`; worker logs | A second worker. |
| Advisor replies are slow | Which step: see "Path of one advisor message" in `docs/architecture.md` | The model calls dominate; hosting does not change them. |
| Members are signed out or limits misfire after the move | The client IP behind the new proxy (`docs/migration-digitalocean.md`) | `trust proxy` setting. |
| Site is slow only for members overseas | Static file timings from that region | A CDN. |

## Hosting concepts map

The ten common cloud building blocks, and what fills each role for Maal.

| Concept | Maal today |
|---|---|
| Compute | One web service and one worker on the app platform. |
| File storage | Object storage for Vault files; the repo for the built bundle. |
| Functions and scheduled jobs | Scheduled jobs on the platform, plus an external scheduler calling `/internal/…` with a bearer secret. |
| Relational database | Managed PostgreSQL in Sydney. |
| Key-value store | None. Sessions and counters are in PostgreSQL. |
| CDN | None. See the trigger above. |
| DNS | Managed outside the host; TTL is lowered the day before the switch. |
| Access control | Host and database consoles. The database role is an open gap in `docs/security/pre-launch-checklist.md`. |
| Queue | `background_jobs` in PostgreSQL. |
| Monitoring and alerts | `/health`, host logs and graphs, the daily backup verification. **No error alerting yet**: nothing pages anyone when `/health` fails or errors spike. |
