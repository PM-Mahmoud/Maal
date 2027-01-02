# Website speed kit

`npm run perf` measures the signed-in website on your machine and prints each
figure beside its budget ([budgets.mjs](budgets.mjs)). It answers "did this change
make it faster?", which the sample member alone can't: 86 transactions hide costs
that 5,160 show.

It needs Node 24, a local PostgreSQL (`postgres`/`postgres` on port 5432, or set
`PGUSER`, `PGPASSWORD`, `PGPORT`), `psql`, `openssl` and Chrome
(`MAAL_CHROMIUM_PATH` if it isn't at `/usr/bin/google-chrome`). It makes its own
database, `maal_perf`, and puts results in `/tmp/hellomaal-perf` (`PERF_DIR`).

```bash
npm run perf                                        # everything, about 2 minutes
ONLY=api npm run perf                               # the API calls alone
KEEP_DATA=1 npm run perf                            # reuse the database from last time
SERVER_FLAGS="--cpu-prof --cpu-prof-dir=/tmp/prof" ONLY=api npm run perf
```

## How it measures

- The sample member with two years of transactions (`grow-sample-member.sql`).
- `db-proxy.mjs` holds each message to the database back by 2 ms (`DELAY_MS`), for
  the distance between the app and its database. It counts round trips and
  statements outside the app. Statements sent together down one connection wait
  once, so they are one round trip.
- `edge-proxy.mjs` serves HTTP/2 with brotli, as Cloudflare does, for first visits.
- The laptop has 50 ms to the server (Perth to Sydney), the phone also a processor
  four times slower.

Treat a difference under 10% between two runs as noise.

## The pieces

Each runs alone while the servers from `run.mjs` are up, or against your own
(`ORIGIN`, sign in first with `pages.mjs login`).

| Script | What it prints |
|---|---|
| `api.mjs` | Each API call alone: time, round trips, size, processor time |
| `pages.mjs pages <label>` | First load of each page. `NET=rttMs,downMbps,upMbps`, `CPU=4`, `WARM=1`, `PAGES=/app,/app/goals` |
| `pages.mjs nav <label>` | Moves inside the app, from Home to each page |
| `interact.mjs` | Time from a key or click to the next paint, and scroll frames, at `CPU=4` |
| `waterfall.mjs /app` | The order a page asks for its files, in waves |
| `files.mjs` | The files every page loads, raw and compressed |
| `profile-page.mjs /app`, `profile-search.mjs` | Where the browser's time goes |
| `profile-server.mjs <file.cpuprofile>` | Where the server's time goes |

## Traps

- Chrome keeps no disk cache behind a self-signed certificate, so `WARM=1` through
  the HTTP/2 proxy measures nothing useful. Use plain HTTP for repeat visits.
- Chrome opens six connections to a plain-HTTP address, so a first load over plain
  HTTP looks far slower than production. Use the HTTP/2 proxy for first visits.
- Logo requests answer 404 locally, because there is no logo key.
