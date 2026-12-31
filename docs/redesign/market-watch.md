# Market watch (redesign session 3, part B)

Flows: HEL-146 Market watch (pilot), HEL-147 Holding detail, HEL-148 Watchlist, HEL-149 Upcoming earnings.
Routes: `/app/invest/market-watch`, `/app/invest/holding/$symbol`. Shared card: `MarketRecapCard` (Invest overview imports it).

## Screens

### Market watch (`/app/invest/market-watch`)
Two columns from 1200px (main + 30% rail), one column below.

Main column
1. Date line (Sydney time, "Monday 30 November 2026") and an ASX status pill: "ASX open" (green dot) or "ASX closed" (red dot). ASX hours 10:00–16:00 Sydney time, Mon–Fri, closed on ASX national holidays (computed: New Year, Australia Day, Good Friday, Easter Monday, Anzac Day, King's Birthday, Christmas, Boxing Day, with Monday substitutes where the ASX observes them).
2. Search: "Search for stocks, ETFs or describe what you're looking for". Ticker/company matches open the holding page; free text that is not a match offers "Ask Maal about …".
3. Markets at a glance: four cards (sparkline, value, % change). Australian shares, US shares (S&P 500), US tech (Nasdaq 100) and AUD/USD. Data: the daily market brief payload (`/api/v1/briefs/market-brief`). Index rows are US-listed ETF proxies (free Finnhub tier cannot quote raw indices), so the card shows the % change and labels the proxy; AUD/USD shows the US cents rate. Sparklines are daily closes (not intraday) from cached briefs.
4. Market recap (`MarketRecapCard`): "Summary" label, "Updated about N hours ago", blocks of headline + paragraph: the brief headline + story, "What markets are watching" + outlook, and each "Looking ahead" event. Never fabricated: content only from the brief pipeline (model output verified, or the deterministic fallback).
5. Upcoming earnings: Mon–Sun fortnight calendar (two rows, as in the design) with previous/next fortnight. Each weekday shows up to two logos and a "+N more" button that opens the day modal (logo, ticker, company). Tickers the user holds or watches sort first. During February and August a note explains ASX reporting season. Source: Finnhub earnings calendar (mainly US-listed companies).

Rail
1. Watchlist (HEL-148): starred items show price + % change; suggestions show an empty star. Title opens the Watchlist drawer (Holding name, Price, Returns, filled star, "Add to watchlist" which focuses the search).
2. Sectors at a glance: 11 GICS sectors, diverging green/red bars scaled to the largest absolute move. US-listed sector ETF proxies (S&P 500 sectors), labelled as such.
3. Popular cryptocurrencies: BTC, ETH, SOL price in AUD (USDT quote ÷ AUD/USD reference rate) and today's % change.

### Holding detail (`/app/invest/holding/$symbol`)
Back link to Market watch. Header: logo, name, ticker · exchange, star toggle. Price + day change. Price chart with ranges 1W 1M 3M 6M YTD 1Y (daily closes). Key stats (previous close, day range, 52-week range, market cap, P/E, dividend yield, beta). About (industry, country, listed, website). Your position (units, value, cost base, gain) when the user holds it in `investments`. News (company news, last 7 days).

## API (all under `/api/v1/market-watch`, session required)
- `GET /status` → `{ exchange, open, label, date, dateLabel, opensAt?, closesAt? }`
- `GET /sectors` → `{ available, sectors: [{ code, name, symbol, changePercent, barPct, direction }] }`
- `GET /crypto` → `{ available, coins: [{ symbol, name, priceAud, changePercent }] }`
- `GET /search?q=` → `{ results: [{ symbol, name, type }] }`
- `GET /watchlist` → `{ items: Quote[], suggestions: Quote[] }`; `POST /watchlist { symbol, name? }`; `DELETE /watchlist/:symbol`
- `GET /earnings?start=YYYY-MM-DD` → `{ start, end, today, available, days: [{ date, total, items: [{ symbol, name, logo, hour, mine }] }], season }`
- `GET /earnings/day?date=YYYY-MM-DD` → `{ date, total, items }`
- `GET /holding/:symbol` → `{ symbol, profile, quote, metrics, news, position, watchlisted }`
- `GET /holding/:symbol/history?range=1M` → `{ range, points: [{ date, close }], change, changePercent }`

Data: Finnhub (`FINNHUB_API_KEY`) for quotes, profile, metrics, search, crypto, earnings, news; financialdatasets (`FINANCIAL_DATASETS_API_KEY`) for daily price history; Frankfurter for AUD/USD. Twelve Data (`TWELVE_DATA_API_KEY` with `TWELVE_DATA_ENABLED=true`) comes first for quotes and daily price history when it is on. Everything degrades to empty states without keys.

Storage: `market_watchlist (user_id, symbol, name, created_at)`, migration `1764600200000`, additive. Every query filters by `user_id`.

Pure helpers: `lib/market-watch.js` (ASX status + holidays, sector bars, USD→AUD, chart range start, series change, earnings week grouping, reporting season, position summary, ticker normalising), tested in `test/market-watch.test.js`.

## Notes
- The HEL-147 Figma file holds the same Market watch screens as HEL-146 (no holding detail screen), so the holding page follows the Market watch card system.
- Watchlist drawer "Returns" column is labelled "Today" because it shows the day's change, not the user's return.

## ASX and US cover (December 2026)
`lib/listings.js` says which market a symbol is on (`CBA.AX` is ASX in AUD, `AAPL` is US in USD) and holds a directory of large ASX listings.

| Part | ASX | US |
|---|---|---|
| Search | Yes, taking turns with US results | Yes |
| News | Market brief headlines and company pages, by web search | Market brief headlines by web search, company pages from Finnhub |
| Market hours | Yes | Yes |
| Research and Radar | News; US figures are never used for an ASX ticker | Yes |
| Prices, charts, key stats, live value | Needs a data plan | Yes, in AUD for holdings picked as US listings |
| Sectors, reporting dates | Needs a data plan | Yes |
| Index moves | US-listed ETF proxy (EWA) | US-listed ETF proxies (SPY, QQQ) |

ASX prices and charts appear by themselves once Twelve Data is on with a plan that covers the ASX (`services/twelvedata.js`): suggestions add BHP and CBA on the ASX, and holding pages show the price and chart. Key stats, sectors and reporting dates would still need their own source.

## Open questions
- Early closes (ASX: Christmas Eve and New Year's Eve; US: the day after Thanksgiving and others) are not modelled.
