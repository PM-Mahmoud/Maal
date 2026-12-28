# Forecast (redesign session 3, part C)

Flows: HEL-150 Forecast (pilot), HEL-151 Creating a forecast, HEL-152 Adding an event.
This is the build contract for the part. Reference screens were read from the
Figma files; no reference images or names are committed.

## Routes

| Path | File | Shell |
|---|---|---|
| `/app/forecast` | `app.forecast.tsx` | AppShell; Forecast section tabs stay (Overview replaced, Retirement / Financial plan / Net worth flow / Report unchanged) |
| `/app/forecast/new` | `app.forecast_.new.tsx` | Full-screen wizard: a fixed overlay above the shell (Back, Close, progress bar, photo panel on the right) |

## Screens

**Empty state (no saved scenario).** Photo hero "*Forecast* your financial future", one line of copy,
white "Start forecasting" button, frosted example card (success %, net worth at 92, mini chart).
Below: benefits, FAQ row, disclaimer.

**Forecast page.** Scenario selector (menu: switch, rename, delete, create new) · tabs Net worth /
Cash flow / Success % · "Add events or customise" (black) · "Save or discard N changes" when the
draft differs from the saved scenario · current net worth vs net worth at the planning age with
change and % · chart by age (SVG; Today, every 4 years) with milestone markers (retirement, super
access, Age Pension starts, events, savings run out, planning age) and hover/focus cards · Summary
card (engine text; "Reword with Maal AI" → `/v1/forecast/summary`, 402 → `UsageLimitPrompt`) ·
Exploration (what-if checkboxes with the change each makes, "Update scenario" applies them to
the draft) · Compare scenarios (other scenarios' net worth at the planning age, "Create new
scenario") · Assets and liabilities forecast table by age with expandable Assets / Liabilities
groups · FAQ carousel · long illustrative-projection disclaimer + the mandatory disclaimer.

**Wizard (HEL-151).** Intro (3 benefits, methodology note) → About you (DOB, address/state,
dependants, forecast with partner + partner income) → Review your accounts (grouped by institution,
Add account → `/app/accounts/connect`) → Review your income (annual income, income growth %,
additional income) → Review your expenses (last 12 months bar chart from
`/v1/reports/transactions`, expenses per month) → Review your liabilities (list or "No liabilities
found") → Retirement goals (lifestyle slider Frugal / Reasonable (recommended) / Same as today /
Lavish with $/mo, custom amount, retirement age, voluntary concessional contributions with the
SG rate and remaining cap shown) → Planning through end of life (planning age with ABS life
expectancy hint, leave a legacy) → Your forecast is ready (View forecast / Add life events) →
"Creating your forecast" loader (saves the scenario) → Forecast page.

**Events (HEL-152).** Modal with tabs Events / Customise data. Your events (retirement toggle +
each event with toggle and "New" badge) · Add event list: Buy a home, Sell home, Have a child,
Education savings, Windfall, Additional income, Equity, Custom. Each opens a form; Buy a home:
title, price, payment type (loan / cash), deposit % (shows $ and an LMI note under 20%), purchase
year, loan term, interest rate, state (links to the state revenue office duty calculator), stamp
duty and purchase costs, impact on expenses (repayment, base expenses, updated total), paying rent
toggle + rent. Saving an event updates the draft and the chart → "Save or discard 1 change" →
Review changes (list, Discard all / Save) → Save to existing scenario or a new one → toast
"Scenario saved".

## API (`routes/forecast.js`, all under `/v1/forecast`, session user only)

- `GET /v1/forecast` → `{ scenarios, setup }` (setup = wizard defaults, accounts by institution,
  liabilities, lifestyle anchors single/couple, life expectancy, rules, state revenue office links)
- `POST /v1/forecast/project` `{ settings, events }` → projection (not saved)
- `GET|PUT|DELETE /v1/forecast/scenarios/:id`, `POST /v1/forecast/scenarios`
- `POST /v1/forecast/summary` → `{ text, source: 'engine'|'ai' }` (metered as one Ask Maal message)

Balances always come from the live records (`db/assets.js getAssetSummary`, the net-worth page's
numbers); scenarios store only settings and events (`forecast_scenarios`, migration
`1764600300000`).

## Engine (`lib/forecast-engine.js`)

Pure, deterministic, today's dollars. Annual steps from today to the planning age; salary growth,
SG and concessional contributions (capped) to super less 15% contributions tax, income tax +
Medicare + HELP from `lib/au-constants.js`; surpluses to a 6-month cash buffer then investments;
shortfalls from cash → investments → super once accessible (preservation age 60 and retired, or
65); income tax applies the $1,000 standard deduction from 2026-27 (salary treated as labour
income; HELP repayment income does not add it back); once retired, up to the transfer balance cap
moves into the tax-free retirement phase (the rest stays in accumulation, taxed) and at least the
age-based minimum is drawn from it each year (any excess beyond spending goes to cash, then
investments); Age Pension from 67 under the assets test and income test with deeming (lower applies, home
exempt; the Work Bonus of $300 a fortnight is applied to employment income at its steady-state
yearly amount); events applied per year; seeded Monte Carlo (500 correlated log-normal paths) for
success % and a p10/p50/p90 band. Tests: `test/forecast-engine.test.js`,
`test/forecast-scenario.test.js`, `test/forecast-api.test.js`.

## AU adaptation

Age Pension (not social security), preservation age and unrestricted access at 65, Super
Guarantee rate and concessional cap from the FY constants, concessional (before-tax) contributions
(no 401k/Roth), ASFA modest/comfortable as lifestyle anchors, ABS life expectancy, states and
territories, stamp duty and LMI awareness (links, no estimate), "education savings", no tax filing
status. New constants live under `forecast` in the 2026-27 set of `shared/au-constants.json` with
sources and `needsHumanReview: true`.

## Open questions / simplifications

- Partner: couple Age Pension rates and ASFA couple standards plus partner take-home pay; the
  partner's own super and assets are not modelled.
- Investment earnings outside super are treated as after tax; the Work Bonus banked balance, transfer
  balance cap indexation and the CGT reform are not modelled.
- Existing loan repayments are assumed to already sit inside monthly expenses. Each debt runs down at
  the member's own rate and minimum (assumed ones when missing) and its repayment leaves expenses
  once it is cleared, in retirement too ("same as today" means today's living costs plus whatever is
  still owed). Year 1 is never below the expenses entered.
- A shortfall shows as negative cash without a cost; surpluses and investments repay it first, and a
  purchase the member can't cover adds a warning.
- Events dated this year count in the first forecast year. Once an event has finished it stops counting
  (its money is in today's balances) and the list says so; one still running, such as a child or rent,
  carries on for its remaining years. Selling a home bought in an earlier year sells the whole property
  total, with a warning when the member seems to own more than that home.
- Stamp duty and LMI are not estimated (state calculators linked instead).
