# Sessions 3 and 4: rules for every part agent

Coordinator: the main Claude session. Integration branches: `redesign/session-3` (Invest, Market watch, Forecast, Equity) and `redesign/session-4` (Estate planning; Brokerage + Tax go to Codex).

## Ownership (the only files you may touch)

| Part | Agent | Branch (from its integration branch) | Owns |
|---|---|---|---|
| Invest | A | `redesign/s3-invest` | `client/src/routes/_authenticated/app.invest.tsx`, `app.invest_.holdings.tsx`; `client/src/components/maal/invest/**`; `routes/invest.js`; `db/invest-*.js`; `lib/invest-*.js`; `services/invest-*.js`; `test/invest-*.test.js`; `scripts/preview-mocks/invest.js`; migrations prefixed `17646001…` |
| Market watch | B | `redesign/s3-market-watch` | `app.invest_.market-watch.tsx`, `app.invest_.holding.$symbol.tsx`; `client/src/components/maal/market-watch/**` (incl. `MarketRecapCard.tsx`, which Invest imports); `routes/market-watch.js`; `db/market-watch*.js`; `lib/market-watch*.js`; `test/market-watch*.test.js`; `scripts/preview-mocks/market-watch.js`; migrations `17646002…` |
| Forecast | C | `redesign/s3-forecast` | `app.forecast.tsx`, `app.forecast_.*.tsx` (wizard); `client/src/components/maal/forecast/**`; `routes/forecast.js`; `db/forecast*.js`; `lib/forecast*.js`; `test/forecast*.test.js`; `scripts/preview-mocks/forecast.js`; migrations `17646003…`; a new top-level `forecast` key in `shared/au-constants.json` (current FY set) |
| Equity | D | `redesign/s3-equity` | `app.equity.tsx`, `app.equity_.*.tsx`; `client/src/components/maal/equity/**`; `routes/equity.js`; `db/equity*.js`; `lib/equity*.js`; `test/equity*.test.js`; `scripts/preview-mocks/equity.js`; migrations `17646004…`; a new `ess` key in `shared/au-constants.json`; **the only part allowed to change net-worth aggregation** (to add visible vested equity) |
| Estate planning | E | `redesign/s4-estate` | `app.services.estate-planning.tsx`, `app.services.estate-planning_.*.tsx`, full-screen wizard route(s) `app.estate-plan.*.tsx` or as you choose under the same prefix; `client/src/components/maal/estate/**`; `services/estate-api.js`; `db/estate*.js`; `lib/estate*.js`; `shared/estate-will.mjs`, `shared/faraid.mjs`; `test/estate*.test.js`, `test/faraid.test.js` (see `docs/redesign/estate.md`) |
| Brokerage + Tax | Codex | `redesign/s4-brokerage-tax` | see `docs/codex/session-4-brokerage-and-tax.md` |

Already scaffolded by the coordinator (do not re-create, just fill in): the empty Express routers in `routes/<part>.js` (mounted in `server.js` before `routes/api`; **put every endpoint under `/v1/<part>/...`** — the router's auth guard only covers that prefix), the empty preview mock modules in `scripts/preview-mocks/<part>.js` (loaded by `scripts/preview-static.js`), nav entries in `sections.ts`, and stub route files listed above.

**Never touch**: `server.js`, `routes/api.js`, `scripts/preview-static.js`, `sections.ts`, `AppShell.tsx`, `globals.css`, `client/src/routeTree.gen.ts` (Vite regenerates it when you run `cd client && npx vite build`; commit the regenerated file only when you add a route, and expect the coordinator to regenerate it at merge), anything in `public/app/` (after a local `vite build`, run `git checkout -- public/app && git clean -fd public/app`), another part's folders. If you need a change there, write it under "Coordinator asks" in your final report.

Shared components you may **import** but not edit: `InstitutionLogo`, `AreaChart`, `Sparkline`, `ChartModal`, `Disclaimer`, `SliderWithInput`, `WidgetRenderer`, anything in `components/ui/`. If one needs a change, copy the minimum into your own folder and note it.

## Process

1. Work only in your own worktree under `~/Developer/maal-s34/<part>` (outside iCloud — never work in the Desktop checkout). It is already on your branch. Install with `npm ci --ignore-scripts` at the root and in `client/`.
2. Read `CLAUDE.md`, `CONTEXT.md`, this file, and your Linear issues (`HEL-…` listed in your prompt) — each has the Figma file key and a screen summary.
3. Take the Figma apart per screen: `get_metadata` (page `0:1`), then `get_screenshot` for each 1920×1320 screen node at `maxDimension` 1600 or more. If the Figma tools are unavailable, use the coordinator's overview exports in `~/Developer/maal-s34/figma-ref/` (one PNG per flow, `s3-*.png` / `s4-*.png`; crop and upscale a screen with `sips` or Python PIL into `/tmp` to read details) and, for higher resolution, the Mobbin tools (`search_flows` / `search_screens`, web platform) for the same flows. **Never commit reference screenshots** to the repo (it is public). Write a short spec in `docs/redesign/<part>.md` (screens, components, copy adapted to Maal, data each element needs, API shape, AU adaptations, open questions). This is your contract; build against it.
4. Build the first flow of your part end to end (the pilot), check it in the preview, then the rest.
5. Backend: new data goes in **additive side tables** with migrations; never alter `users`, `linked_accounts`, `transactions` or `session`. Every per-user query filters by `user_id` in SQL. Financial maths (projections, tax, vesting, returns, percentage splits) lives in pure functions with deterministic tests in `test/`.
6. Every AU constant comes from `shared/au-constants.json` through the existing wrappers. If a value is missing, add it to your own key with `sources` and leave a note for human review.
7. Add mock responses for every endpoint your pages call to your `scripts/preview-mocks/<part>.js` so `node scripts/preview-static.js` renders the pages with realistic data (use the example names "Mahmoud" / "Mahmoud Abumarzouq" and real AU institutions).
8. Run `npm test`, `node scripts/render-test.js`, `cd client && npx tsc --noEmit -p .` (TypeScript lives in client/). Check each screen at 1440px and 375px, light and dark, in the static preview. Fix until clean (max three attempts on any failing test, then stop and report).
9. Commit in small logical commits on your branch (end each message with the Co-Authored-By line from your prompt). Push your branch. **Do not open a PR to main and do not merge.** The coordinator merges parts into the integration branch, rebuilds the bundle and opens one PR per session.

## Copy, design and compliance

- Copy layout, spacing, hierarchy and interactions from the screenshots; never the reference app's name, logo, wording, photos or claims. Never write the reference app's name anywhere (repo is public), or a partner's name when an NDA or agreement says not to. Naming data, AI and other providers is fine when it helps.
- Australian English and AU context: AUD, ATO, super, Age Pension, HECS, states and territories, +61, DD/MM/YYYY.
- Lora headings (italic accent word in photo heroes), Inter body, `#F8F9F6` page background, white cards, black primary buttons, section labels in the existing small uppercase tracked style. Use tokens from `globals.css`. Category charts use `shared/category-colours.mjs` colours, not grey.
- Photo heroes: close-up natural textures, Unsplash free licence; credit in a code comment; optimised `-900.jpg` + full size under `client/public/images/<part>/`.
- Mandatory disclaimer on every page (the `Disclaimer` component).
- Maal is education-only: no personal advice, no recommending new interest-bearing products. Partner products are display and link-out only.
- Anything that does not work or does not make sense mid-build: do not build it; list it under "Deferred" in your report.

## Final report (your last message)

- Branch name and head commit
- Flows done (HEL ids) and what each screen does
- Tests added and results of the three checks
- Screenshots taken (paths)
- Migrations added (need human review)
- Deferred items
- Coordinator asks (changes needed in files you don't own)
