# Invest (redesign session 3, part A)

Flows: HEL-142 Investments (pilot), HEL-143 Holdings, HEL-144 Pro view, HEL-145 Adding holdings.
Routes: `/app/invest` (Overview tab) and `/app/invest/holdings` (Holdings tab). The Market watch
tab and `/app/invest/holding/$symbol` belong to part B. Section tabs come from `sections.ts`.

## Screens

### Overview, empty (no investment rows and no manual holdings)
- Photo hero card (dark foliage texture, scrim): Lora headline with italic accent "*Track* your
  investments", two short lines of copy adapted for AU (shares, ETFs, crypto, managed funds),
  white "Connect your accounts" button → `/app/accounts/connect`, secondary "Add a holding
  manually" link (opens the Add holding dialog).
- Frosted "glass" preview card: an illustrative allocation-vs-target list (Australian shares,
  International shares, Crypto, Cash) with example bars. Purely illustrative, aria-hidden.
- Reassurance line about read-only CDR connections.

### Overview, connected
1. **Portfolio card**: header label PORTFOLIO, view switch (balance / compare vs benchmarks),
   ask-Maal spark button.
   - Accounts rail (collapsible on desktop, horizontal list on phones): each account shows
     `InstitutionLogo`, name, value, "updated" time and its return since cost when known.
   - Market status dot: "ASX open" (green) / "ASX closed" (red) from ASX trading hours
     (10:00–16:00 Sydney time, Mon–Fri; public holidays are not modelled).
   - "Live balance estimate" switch: replaces stored values with units × latest quote for holdings
     priced in AUD; persisted in localStorage.
   - Total balance (with info tooltip explaining the sources), change for the range.
   - Area chart of the investments balance from daily net-worth snapshots, ranges
     1W / 1M / 3M / 6M / YTD / 1Y.
   - Compare mode: chips for Portfolio + benchmarks (ASX 200, S&P 500, Nasdaq 100, Global shares)
     each showing its return for the range; lines rebased to 0 % at the range start; hover
     tooltip with date and each series' return. Benchmarks without price history show "–".
2. **Holdings card** (label links to the Holdings tab): Top movers (today's % move, sparkline
   when history exists, % pill) and Total value (largest first) lists, five rows each.
3. **Allocation & risk card**: tabs Asset allocation (stacked colour bar + class tiles with value,
   share and return) and Risk assessment (the saved risk profile band from
   `/api/v1/risk-profile` data with its plain-language summary, or a prompt to take it at
   `/app/settings/risk-profile`). Education only; no "should" language.
4. **Market recap card**: `MarketRecapCard` from part B (placed only).

### Holdings tab
- Toolbar: All accounts dropdown, return period dropdown (Since purchase / Today), Pro view
  switch, search (symbol or name), kebab menu (Add holding, Download CSV).
- Standard table: Holding (logo or monogram, ticker, name), Units, Total value (sortable, default
  desc), Unit price, Return %, Return $. Every column sortable. Pagination with items per page
  (10 / 25 / 50) and "1–n of N". Rows link to `/app/invest/holding/$symbol` when a ticker exists.
- Pro view (persisted in localStorage `maal.invest.proView`): denser rows and columns Unit price,
  Day change ($ and %), Avg cost, Cost basis, Allocation %, Avg volume, Market cap, P/E, 52W
  change %. Market metrics come from the market data provider when configured, otherwise "N/A".
  The period dropdown hides in pro view (as in the reference).
- Horizontal scroll inside the card at phone width.

### Add holding (dialog)
Step 1: search ticker (ASX and US listings, crypto). Step 2: holding summary (symbol, name,
latest price if known), Units, Price paid per unit (AUD), Purchase date (DD/MM/YYYY), Account
(existing manual account names or a new name, default "Manual holdings"), Type. Cancel / Save.
Toast "Holding added" with "Add another". Manual holdings can be removed from the kebab on the
Holdings table.

## Data and API (all under `/api/v1/invest`, auth-guarded, user-scoped SQL)
- `GET /overview?range=1M` → `{ as_of, market, connected, accounts[], total, live_total, series[],
  change, holdings[], allocation[], risk }`
- `GET /holdings` → `{ as_of, accounts[], holdings[] }` (holding rows include pro metrics when
  available)
- `GET /benchmarks?range=1M` → `{ range, series: [{ key, label, change_pct, points[{date,pct}] }] }`
- `GET /symbols?q=` → `[{ symbol, name, kind, exchange }]`
- `POST /holdings` → creates a manual holding; `DELETE /holdings/:id` removes a manual holding.

Holdings come from the existing `investments` table (manual rows and provider account rows).
A manual holding is written to `investments` through the same columns as the existing manual
asset path, so it counts in net worth without touching aggregation code, plus an additive side
table `invest_manual_holdings` (symbol, exchange, account name, unit cost, purchase date, last
price). Returns maths is pure in `lib/invest-returns.js` (tests: `test/invest-returns.test.js`).
Holding validation in `lib/invest-holdings.js` (tests: `test/invest-holdings.test.js`).

## AU adaptations
AUD formatting, ASX first in search and benchmarks, ASX trading hours, DD/MM/YYYY dates,
"units" for managed funds/ETFs, CDR wording for connections, no US retirement account copy.

## Open questions / deferred
- FX: quotes for non-AUD listings are not converted, so live estimates apply to AUD-priced
  holdings only.
- Period returns (1M, 3M…) per holding need price history; the period dropdown offers
  Since purchase and Today.
- Benchmark history depends on the market data plan (candles); without it chips show "–".
- Canonical (`holdings`) rows from statement imports are not merged yet, to avoid double counting
  with the legacy compatibility rows.
