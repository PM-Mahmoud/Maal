# Dashboard database round trips

(codex), 24 November 2026.

A signed-in member's API reads (GET) carry a `Server-Timing` header: the time the
server took, how much of it was spent waiting for the database, and how many
statements and separate waits that was (a wait is the fewest round trips possible). Browsers show it in their Network panel.
`npm run perf` measures whole pages ([scripts/perf](../scripts/perf/README.md)).

Set `MAAL_QUERY_METRICS=1` on a development server. The summary at the end of
each API response shows statement count, peak simultaneous statements, summed
query time, and request time. It records the static Express route pattern
without SQL, parameters, the request URL, or user identifiers. The switch is
disabled in production.

Fixture counts below exclude session queries and distinguish serial dependency
depth from peak overlap. They are measurements of database calls in the request
handlers on populated fixtures, with no network latency estimate.

| Request or operation | Statements before → after | Serial depth before → after |
| --- | ---: | ---: |
| Wealth summary, including canonical parity reads | 11 → 5 | 1 → 1 |
| Home score, profile and asset input reads | 12 → 6 | 1 → 1 |
| Recurring transactions, populated | 3 → 3 | 3 → 2 |
| Net-worth snapshots query | 1 → 1 | 1 → 1 |
| Per-account net-worth history query | 1 → 1 | 1 → 1 |

Score history includes today's value, so one statement writes today's score and
reads the history (30 December 2026, HEL-170). The lineage write depends on the
calculated score and runs beside it, also as one statement. Net-worth snapshot history and account-filtered history are reads.
Their writes already run through the daily capture job. That job keeps immutable
first observations and batches the account inserts into one statement.

The remaining Home and Spending requests can be timed from the same development
logs. These counts are scoped to the affected endpoints and snapshot paths.

## Home in one request (HEL-171, 30 December 2026)

`GET /v1/home` (`services/home.js`) returns every section of Home. Inside it,
`lib/shared-reads.js` lets the sections share one read of the profile, account
rows, asset summary, equity and budgets. The older endpoints stay for the other
pages and the iPhone app. These counts are taken in the database driver on the
sample member and include the two session statements of each request.

| Request or operation | Statements before → after |
| --- | ---: |
| One Home load, all requests | 203 → 115 |
| `/v1/home` | new, 40 |
| `/v1/goals` | 15 → 12 |
| `/v1/briefs/weekly-recap` | 19 → 16 |
| `/v1/transactions` | 8 → 6 |
| `/v1/score` | 18 → 17 |
| `/v1/home-insights` | 13 → 12 |

Until 3 January 2027 the count missed statements that waited for a free
connection: it showed 157 for the old Home, not 203. They now count under the
request that sent them.

## Stored transaction facts and the read lane (HEL-470, 3 January 2027)

`npm run perf`, a member with 5,160 transactions, 2 ms per round trip. Trips are
counted between the app and the database, so reads sent together count once.

| Request | Time before → after | Round trips before → after |
| --- | ---: | ---: |
| `/v1/home` | 214 → 86 ms | 42 → 5 |
| `/v1/transactions`, three years | 161 → 89 ms | 6 → 6 |
| `/v1/transactions/recurring` | 107 → 37 ms | 7 → 6 |
| `/v1/reports/transactions`, five months | 57 → 43 ms | 8 → 9 |
| `/v1/financial-health` | 113 → 112 ms | 43 → 32 |
| `/v1/goals` | 18 → 16 ms | 11 → 4 |
| `/v1/cashflow-forecast` | 34 → 25 ms | 4 → 5 |

## Each screen asks for what it draws (HEL-470, 3 January 2027)

The same measurement. Home, Spending, Budget, Categories and Goals used to read a
member's transactions and add them up in the browser. The database adds them up
now (`db/spending-totals.js`), from `transaction_facts` alone, which also holds
each transaction's day, amount, account and pending mark. Only Transactions,
Reports and a list of purchases read rows (`db/transaction-rows.js`), as one text
per column. `/v1/home`, `/v1/transactions` and `/v1/reports/transactions` stay as
they were for the iPhone app.

| What the page needs | Time before → after | Size before → after |
| --- | ---: | ---: |
| Home's figures (`/v1/home` → `/v1/home/page`) | 70 → 42 ms | 978 → 14 KB |
| Spending and Goals, three years (`/v1/transactions` → `/v1/spending/totals`) | 66 → 22 ms | 1,912 → 4 KB |
| Transactions, three years (`/v1/reports/transactions` → `/v1/transactions/rows`) | 106 → 30 ms | 2,050 → 371 KB |
| `/v1/transactions/recurring` | 37 → 23 ms | unchanged |

Most of what is left of Home's 42 ms is the score and the two records it writes
on each read.
