# Equity (redesign session 3, part D)

Flows: HEL-153 Equity (pilot), HEL-154 Adding an equity, HEL-155 Editing equity info, HEL-156 Showing equity in net worth.
Routes: `/app/equity` (Overview tab) and `/app/equity/portfolio` (Portfolio tab). Section tabs come from `nav/sections.ts`.

## Screens

| Screen | What it shows | Data |
|---|---|---|
| Empty state (both tabs, no companies) | Photo hero, Lora headline "*Understand* your equity", two lines of copy, white "Add my equity" button, frosted example card (vested / unvested, total exercise cost ring, cost of exercise and tax lines, marked Example), reassurance line; Benefits row (Track every grant / Know what's yours and when / See the cost of exercising) | none |
| Add equity modal: Company type | "Is this company listed or private?" radios: Listed on a stock exchange (for example the ASX) / Private company. Security footnote, Next | — |
| Company info | Company name, Market value per share, Latest share price (A$). Callout: where to find these (offer documents, the plan portal, the ASX for listed companies). Back / Next | — |
| Select grant type | Option (tag "Employee option"), Right (tag "Performance or service right", covers RSU-style rights), Share (tag "Employee share"). One-line description each. Back / Next | — |
| Add details | Type tag, Grant ID, Quantity; Grant or purchase date, Exercise or purchase price (rights default $0); Tax treatment select (tax-deferred / taxed upfront / startup concession, the last only for private companies) with tooltip; "Does it have a vesting schedule?" Yes / No with tooltip. Yes shows vesting start, vesting period (months), cliff (months), frequency. Back / Add | — |
| Overview | Company selector, company name, latest share price + market value (info tooltips); Estimated net grant value + Vested / Unvested (value and share counts); Vesting schedule chart (number of shares, vested area vs total line, hover tooltip with month, grants vesting that month, monthly total, total vested); How it's calculated card (link opens explainer dialog); Exercising options card (ring: total cost of exercising vested options, legend Cost of exercise / Tax from exercise (estimate), total line) | `GET /api/v1/equity` |
| Portfolio | Company header (name, latest share price, market value, employment status, Edit info, Add grant); Your grants table (grant + type tag, quantity + vested, next/final vesting date, schedule summary, exercised, exercise price, actions: show/hide in net worth, delete, edit); Add company | same |
| Edit info modal | Market value per share*, Latest share price*, "How to find this information?" callout, Employment status (Employed / No longer employed). Save changes → toast "Company valuation updated" | `PATCH /api/v1/equity/companies/:id` |
| Net worth toggle | Eye icon on each grant. Off = hidden (default). On → toast "Your equity is now displayed in your net worth". Off → "Your equity is no longer counted in your net worth" | `PATCH /api/v1/equity/grants/:id {show_in_net_worth}` |

## API (all under `/api/v1/equity`, session `user_id` in every query)

- `GET /v1/equity` → `{ companies: CompanyView[], netWorth: { total, accounts } }`. Each `CompanyView` has the stored company, its grants (each with computed `vested`, `unvested`, `nextVestDate`, `finalVestDate`, `value`), `summary` (net grant value, vested/unvested value and counts), `schedule` (monthly points) and `exercise` (cost, tax estimate, vested unexercised count). Maths are server-side in `lib/equity.js`; the client only formats.
- `POST /v1/equity/companies`, `PATCH /v1/equity/companies/:id`, `DELETE /v1/equity/companies/:id`
- `POST /v1/equity/companies/:id/grants`, `PATCH /v1/equity/grants/:id`, `DELETE /v1/equity/grants/:id`
- `GET /v1/equity/net-worth` → `{ total, accounts: [{ id, label, value }] }` (visible vested equity, for Home)

## Maths (lib/equity.js, tested in test/equity*.test.js)

- Vesting: no schedule = fully vested on the grant date. With a schedule: nothing before the cliff, then whole periods (monthly / quarterly / yearly) of `quantity × elapsed / period`, rounded down to whole units, all units at the end.
- Value per unit uses the latest share price. Options: `max(0, price − exercise price)` per unexercised unit; exercised options, rights and shares count at the full price.
- Net grant value = vested + unvested value. Net worth = vested value of grants shown in net worth (unvested never counts).
- Exercise cost = vested, unexercised options × exercise price.
- ESS tax estimate (education only): for tax-deferred options and rights, the discount at the deferred taxing point (`market value − exercise price` per unit) is added to the user's annual income from their profile, and the estimate is the difference in `lib/tax.js` `estimateTax` (brackets, low income tax offset, Medicare levy, HELP). Taxed-upfront grants were taxed at grant (no extra estimate). Startup concession: no tax at exercise; taxed under CGT on sale.

## AU adaptations

Employee share schemes (Division 83A): options, rights, shares; tax-deferred vs taxed-upfront; deferred taxing point (latest 15 years after grant); startup concession; "market value" wording. No US terms. ESS figures live in `shared/au-constants.json` under each FY set's `ess` key with sources, flagged for human review.

## Open questions

- Should the Home net-worth card list equity as an account? It sums account rows on the client, so it needs a small change in `useHomeData.ts` (coordinator ask).
- Should a sale of shares (CGT event) be modelled? Out of scope.
