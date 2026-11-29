# Codex brief: Session 4 — Brokerage and Tax pages

You are building two pages in the Maal web app (an Australian personal-finance app) to match Figma reference designs. This is part of the "Website redesign: 85 flows" project. Other agents are building other pages in parallel, so **stay strictly inside the files listed under "You own"**.

Linear issues: HEL-157 (Brokerage), HEL-158 (Explore bundles, blocked — see below), HEL-159 (Tax).

## Branch and setup

```bash
git fetch origin
git switch -c redesign/s4-brokerage-tax origin/redesign/session-4
npm ci --ignore-scripts
cd client && npm ci --ignore-scripts && cd ..
```

Open the PR **into `redesign/session-4`** (not `main`). PR body must contain:

```
Fixes HEL-157
Fixes HEL-159
```

Do **not** commit anything in `public/app/` and do **not** hand-edit `client/src/routeTree.gen.ts`. The coordinator rebuilds the bundle once at the end.

## Read first

- `CLAUDE.md` (all of it — the rules on copy, partners, disclaimers and the design system apply to you)
- `client/src/globals.css` (light and dark tokens)
- `client/src/components/maal/coming-soon/ComingSoonPage.tsx` and `coming-soon.css` (current pages you are replacing; reuse the "Notify me" mechanism, which posts to `/feedback` with `[service-interest] <key>`)
- `client/src/routes/_authenticated/app.spending.tsx` and `client/src/components/maal/spending/` for how a redesigned page is put together (cards, section labels, FAQ carousel patterns if present)

## Figma

Each file has one page with a frame of 1920×1320 screenshots of the reference app. Use the Figma MCP (`get_metadata` on page `0:1`, then `get_screenshot` per screen node at `maxDimension` 1600+) to read them. If you cannot reach Figma, ask Mahmoud for the exported screenshots. Never commit reference screenshots (public repo).

| Flow | File key | Notes |
|---|---|---|
| Brokerage | `UF9e0d5nQvLATunsNc10YR` | frame `1:2`, 3 screens |
| Explore bundles | `A8XbCwx6Sxq1xtQZYdnUee` | **file is empty** — do not invent a design |
| Tax | `DcnM2tlTiBtBA30KZgWViE` | frame `1:2`, 3 screens |

The screenshots are from a US reference app. Copy its **layout, spacing, hierarchy and interactions**, never its name, logo, wording, images or claims. Never write the reference app's name or any partner's name anywhere (code, comments, copy, commits, PR). The repo is public.

## What to build

### 1. Brokerage — `/app/services/brokerage`

Structure from Figma:

1. Page title "Brokerage", tabs **Overview** / **Explore bundles** (in-page tabs; use `?tab=bundles` in the URL so it can be linked).
2. Full-width photo hero (rounded, dark overlay) with a Lora heading where one word is italic, e.g. "A single place to *grow* your wealth", a one-line subhead, and **three glass cards**:
   - Cash account (savings rate card with example "interest earned" rows)
   - Automated index investing (balance + line chart)
   - Themed bundles (three theme rows + "Explore bundles" button that switches tab)
   Each card has a white primary CTA at the bottom.
3. **Benefits** card: three items with icons.
4. **FAQ** card: horizontal carousel of question cards with "Read more" and prev/next arrows.
5. Footnote / legal block in small muted text.

Maal rules for this page:

- Partner products are **display and link-out only**. Maal does not open accounts, hold money or give advice. Every CTA is either "Notify me" (posts `[service-interest] brokerage-cash`, `brokerage-index`, `brokerage-bundles`) or a link-out once a partner URL exists. Use "Notify me" for now.
- Example figures in the glass cards are clearly illustrative ("Example") and must not be presented as a rate Maal offers. Do not quote a specific interest rate.
- No US terms: no FDIC, SIPC, APY, AUM-fee claims, "minimums $1". If you need an AU equivalent, keep it general and true (e.g. "Accounts are provided by licensed Australian partners"). Do not mention the Financial Claims Scheme unless phrased as general education.
- Benefits copy: e.g. "Profit-based by default", "Licensed partners", "Track it all in Maal" — keep it accurate to CLAUDE.md (profit-based approach, no new interest-bearing debt recommendations).
- FAQ: 4–6 short Maal questions (What is Maal Brokerage? Does Maal hold my money? Who provides the accounts? Is this financial advice? How do I get notified?). Answers in Australian English, educational only.
- Footnote must include the mandatory disclaimer from CLAUDE.md verbatim.

### 2. Explore bundles tab (HEL-158 — blocked)

The Figma file is empty. Build only a minimal placeholder inside the tab: three theme cards (same three themes as the hero card, generic names such as "Clean energy", "Australian dividends", "Global tech"), each with a one-line description and "Notify me". Add a comment in the component: `// HEL-158: replace with the Figma design once the file has frames.` Do not put "Fixes HEL-158" in the PR.

### 3. Tax — `/app/services/tax`

Structure from Figma:

1. Page title "Tax".
2. Photo hero (blue/dusk image) with a countdown chip "⏳ N days left to lodge your tax return", Lora heading "*Lodge* your tax return", subhead, and **two glass plan cards**:
   - "Lodge it yourself" — Free — ticks: guided checklist from your Maal data, deductions summary, link to myTax
   - "Expert help" — "From a registered tax agent" (no price) — ticks: review by a registered tax agent, questions answered before you lodge
   CTAs: "Open myTax" (link-out to `https://my.gov.au` — external, `rel="noopener noreferrer"`) and "Notify me" (`[service-interest] tax-agent`).
3. **How to lodge**: four numbered steps (01–04) with icons, e.g. Review your Maal summary · Gather your documents (Vault) · Answer the guided questions · Lodge and track your refund.
4. **FAQ** carousel (When is the deadline? Can Maal lodge for me? — no; What's pre-filled? Do I need a tax agent?).
5. Footnotes, including the mandatory disclaimer verbatim.

Countdown:

- Deadline is **31 October** for individuals lodging themselves (agents have later dates — mention only generally). Read it from `shared/au-constants.json` if a key exists; if not, add **one** key (e.g. `"selfLodgementDeadline": "10-31"` in the current FY set) and read it through the existing wrapper (`lib/au-constants.js` / the client wrapper). Do not hard-code dates in the component.
- Put the day-count calculation in a small pure function (e.g. `client/src/components/maal/services/tax/deadline.ts` or `lib/tax-deadline.js`) and add a deterministic test in `test/` (e.g. 1 July → 122 days, 31 October → 0, 1 November → counts to next year's 31 October). Use Australia/Sydney dates.
- Maal never lodges returns and never gives tax advice. Say so in the FAQ.

### 4. Nav

Already done by the coordinator: `soon` tags are removed for Tax and Estate planning in `sections.ts`. Do not edit that file.

## You own (only touch these)

- `client/src/routes/_authenticated/app.services.brokerage.tsx`
- `client/src/routes/_authenticated/app.services.tax.tsx`
- `client/src/components/maal/services/brokerage/**` (new)
- `client/src/components/maal/services/tax/**` (new)
- `client/src/components/maal/services/services.css` (new, shared by your two pages)
- `client/public/images/services/**` (new hero photos — see below)
- `test/tax-deadline.test.js` (new) and the pure function file
- One added key in `shared/au-constants.json` (only if needed)
- `scripts/preview-mocks/services.js` (new, if your pages call an API in the static preview)

Anything else: leave it and write it in the PR under "Out of scope / follow-ups".

## Design system

- Headings: Lora (italic word in hero headings, as in Figma). Body/UI: Inter. Section labels: small uppercase mono-style tracking like existing cards (copy the class used on Spending cards).
- Page background `#F8F9F6` light, white cards, 1px subtle borders, black primary buttons (white on photo heroes).
- Use tokens from `globals.css`; support dark mode via the existing tokens. Glass cards: translucent white with backdrop blur on the photo.
- Hero photos: close-up natural textures, Unsplash free licence (e.g. green foliage for Brokerage, dusk sky for Tax). Save two sizes like `client/public/images/coming-soon/*-900.jpg` and the full version; use `loading="eager"` for the hero only. Record the Unsplash photo URL and photographer in a comment next to the `<img>`.
- Layout must work at **1440px and 375px** (cards stack on mobile, FAQ carousel scrolls horizontally, no horizontal page scroll).
- Australian English throughout (lodge, organise, licence (noun)).

## Checks before you open the PR

```bash
npm test
node scripts/render-test.js
(cd client && npx tsc --noEmit -p .)
node scripts/preview-static.js   # open /app/services/brokerage and /app/services/tax
```

Check both pages at 1440 and 375, light and dark. Attach four screenshots per page to the PR.

## PR description template

```
Session 4: Brokerage and Tax pages (Codex)

Fixes HEL-157
Fixes HEL-159
Refs HEL-158 (Figma file empty; placeholder tab only)

What changed
- …

Checks
- npm test: …
- render-test: …
- tsc: …
- Screenshots: 1440/375 × light/dark

Out of scope / follow-ups
- …
```
