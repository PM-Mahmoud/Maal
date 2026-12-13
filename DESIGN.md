# HelloMaal design rules

The visual rules for the redesigned HelloMaal surfaces, written for coding agents and anyone building a screen. Values here are copied from the code; where the two disagree, the code wins and this file needs fixing.

Sources of truth:

| What | File |
|---|---|
| App shell, cards, buttons, light tokens (`--mh-*`) | `client/src/components/maal/home/home.css` |
| Standalone page frame (`.mp-*`) | `client/src/components/maal/page/page.css` |
| Dark palette (`--dk-*`) and every dark re-point | `client/src/theme-dark.css` |
| Landing and welcome tokens (`--v2-*`) | `client/src/v2-landing.css` |
| Category and data colours | `shared/category-colours.mjs`, `client/src/components/maal/spending/categoryColour.ts` |
| Navigation and its icons | `client/src/components/maal/nav/sections.ts` |
| Fonts | `public/css/fonts.css` (self-hosted) |

## 1. Visual theme

Calm, editorial, mostly monochrome. A warm off-white page, white cards with a hairline border, serif headings at regular weight, near-black buttons. Colour is kept for data: category charts, gains and losses, and one teal accent for links and badges. Nothing glows, nothing has a gradient background, and cards do not cast shadows.

## 2. Colour palette

Use the tokens, never the hex values, inside the app. Tokens are set on `.mh` and `.mh-shell`.

| Role | Token | Light | Dark |
|---|---|---|---|
| Page | `--mh-bg` | `#F8F9F6` | `#050505` |
| Card | `--mh-card` | `#FFFFFF` | `#101010` |
| Hover surface | `--mh-hover` | `#EEEFEC` | `#161616` |
| Chip, active nav, pressed | `--mh-chip` | `#F5F5F4` | `#1C1C1C` |
| Hairline | `--mh-line` | `#E4E5E2` | `#232323` |
| Strong line | `--mh-line-strong` | `#B9BAB8` | `#383838` |
| Text | `--mh-ink` | `#121313` | `#F2F2F2` |
| Secondary text | `--mh-muted` | `#686969` | `#A3A3A3` |
| Primary button | `--mh-btn` / `--mh-btn-ink` | `#020109` / `#FFFFFF` | `#F2F2F2` / `#050505` |
| Badge | `--mh-badge` / `--mh-badge-ink` | `#D6F7FF` / `#006B87` | `#0E3542` / `#9BE7F8` |
| Gain | `--mh-good` | `#007758` | `#2FC197` |
| Loss | `--mh-bad` | `#D14343` | `#F07171` |
| Single-series chart line | `--mh-chart` | `#2196E0` | `#3AA5EC` |
| Ask HelloMaal (AI) accent | `--mh-spark` | `#6B49DC` | `#A894FF` |

Landing and welcome pages use the matching `--v2-*` set, with one accent: `--v2-accent` `#0F8FA6` (light) for links, focus rings and small highlights.

**Category and data colours.** The 18 spending groups each have a tested light and dark colour in `shared/category-colours.mjs`. In React, get them through `catColour()`, `catVars()`, `dataColour()` and `dataVars()` from `spending/categoryColour.ts`. Never hard-code a category hex and never draw category charts in grey. Colour is never the only cue: every category visual also carries a name, an icon or a legend.

**Legacy tokens to avoid.** `client/src/globals.css` still defines the old theme: orange `--primary` (`#E4572E`), Space Grotesk and Bricolage Grotesque fonts, and heavy 800-weight headings. On redesigned surfaces do not use Tailwind's `bg-primary`, `text-primary` or `font-display`.

## 3. Typography

| Use | Font | Size and weight |
|---|---|---|
| Headings, page titles | Lora (`--mh-serif`) | weight 400, letter-spacing `-.01em`; greeting 26px, 32px from 768px; card titles 22 to 26px |
| Body and UI | Inter (`--mh-sans`) | 15px, line-height 1.45 |
| Big figures | Inter | 32px (`.mh-big`) or 28px (`.mp-big`), weight 400, `tabular-nums` |
| Section and card labels | Inter | 12px, uppercase, letter-spacing 2px, muted (`.mh-card-label`, `.mp-label`) |
| Small print | Inter | 13px |

- Headings are regular weight, not bold. Set the font and weight explicitly, because the base `h1` to `h4` rule in `globals.css` still applies the legacy font at weight 800.
- An italic accent word in a Lora heading is for photo heroes only.
- Every money figure uses `tabular-nums`.

## 4. Components

Reuse these classes before writing new CSS.

| Component | Class | Rules |
|---|---|---|
| Card | `.mh-card`, `.mp-card` | card colour, 1px `--mh-line` border, radius 21px, body padding 20px, no shadow |
| Card header | `.mh-card-head` | min-height 76px, padding 16px 20px, bottom hairline |
| Primary button | `.mh-btn-ink` | black, height 44px, radius 8px, 15px text. One per view where possible |
| Secondary button | `.mh-btn-outline` | card colour, 1px `--mh-btn-line` border, height 40px, radius 10px |
| Wide button | `.mh-btn-wide` | full width, height 50px, 17px text |
| Icon button | `.mh-iconbtn` | 44px circle on the chip colour, 20px icon |
| Section tabs | `.mh-tab` | 16px text, radius 8px, active tab on the chip colour |
| Sidebar item | `.mh-nav` | 15px text, 17px icon, radius 8px |
| Badge | badge tokens | pale cyan background, dark teal text |
| Amount | `.mh-amount` | put this on every money figure so privacy mode hides it |

- **Icons:** `lucide-react` only, as line icons. Category icons come from `spending/breakdown/icons.ts` and `spending/overview/categoryIcons`.
- **Bank logos:** `InstitutionLogo` for supported Australian institutions.
- **Dialogs, menus, selects:** the Radix-based components in `client/src/components/ui/`.
- **Charts:** hand-built SVG (`home/AreaChart.tsx`, `invest/InvestChart.tsx`, `spending/reports/charts.tsx`). Do not add a chart library.
- **Disclaimer:** the `Disclaimer` component is mandatory on every page.

## 5. Layout and spacing

- The shell sets three fluid tokens: `--mh-gutter` (16px on phones up to 40px), `--mh-max` (1600px content cap) and `--mh-side-w` (sidebar, 216 to 256px). Content sits left-aligned at the gutter, never centred mid-screen.
- Standard gap between cards is 20px. Home becomes two columns from 1200px.
- **Spacing grid:** new work uses multiples of 4px (4, 8, 12, 16, 20, 24). Tailwind's spacing scale already follows this. Existing off-grid values, such as the 21px card radius and 15px body text, are deliberate matches to the Figma flows; leave them.
- **Nested radius:** a rounded element inside a rounded container uses the outer radius minus the gap between them, with a floor of 8px. In practice: cards 21px, controls inside cards 8 to 10px, pills and round buttons 999px.
- Navigation areas (Track, Services, Calculators, Account) are defined in `nav/sections.ts`. Spending sub-pages use the non-nested `app.spending_.<page>.tsx` route convention.

## 6. Depth

- Light mode separates surfaces with the hairline border, not shadows. Only floating layers (chart read-outs, popovers, dialogs) carry a shadow.
- Dark mode shows elevation by getting lighter, one step per level: page `#050505`, card `#101010`, raised or hover `#161616`, chip or pressed `#1C1C1C`. Never use a shadow to lift a dark surface, and never put a surface darker than the one beneath it.

## 7. Do and don't

Do:

- Keep buttons, text and chrome monochrome; spend colour on data.
- Give every chart a text summary in `aria-label`, and hide decorative parts with `aria-hidden`.
- In privacy mode, leave amounts out of `aria-label` and `title` text as well (read `usePrivacy()` from `home/prefs.ts`).
- Keep focus visible: a 2px outline with a 2px offset.
- Write Australian English with Australian context: AUD, ATO, super, DD/MM/YYYY.
- Use "Mahmoud" and "Mahmoud Abumarzouq" as example names, and real Australian institutions in examples.

Don't:

- Don't name partners or reference apps anywhere. The repository is public.
- Don't write "Australian-built" or similar slogans.
- Don't use cream or beige backgrounds around redesigned pages.
- Don't add gradients, glows, sparkle decoration or drop shadows on cards.
- Don't recommend new interest-bearing products in copy. Partner products are display and link-out only.
- Don't commit reference screenshots.

**Motion:** transitions are 0.15s on colour, background or border, and never longer than 0.3s for interface feedback. Every animation needs a `prefers-reduced-motion: reduce` rule that turns it off.

**Photo heroes:** close-up natural textures, Unsplash free licence, credited in a code comment.

## 8. Responsive rules

- Check every changed screen at 1440px and 375px, in light and dark.
- Common breakpoints in the code: 480px and 640px (phone layouts), 768px (larger type and padding), 1200px (two-column Home).
- No sideways scrolling at 375px. Tables become stacked rows or scroll inside their own card.
- Interactive targets are at least 40px high; primary actions and icon buttons are 44px.

## 9. Agent prompt guide

When asked to build or change a screen:

1. Read this file, then the nearest existing page in `client/src/components/maal/` and copy its structure.
2. Render inside the app shell so the `--mh-*` tokens apply. For a standalone page use the `.mp` frame in `page/page.css`.
3. Reuse the classes in section 4. Add new CSS to a feature-scoped file next to the component, with its own prefix. Do not edit `globals.css`.
4. Use tokens for every colour. Dark mode should then work without extra rules; if a new token is needed, add its dark value in `theme-dark.css`.
5. Put `.mh-amount` on every money figure and mask amounts in labels in privacy mode.
6. Add the `Disclaimer` component.
7. Preview with `node scripts/preview-static.js` and check 1440px and 375px in light and dark.

A short brief that works: "Build <screen> as a `.mp` page: Lora 400 title, white 21px cards on the `#F8F9F6` page, one black primary button, Inter 15px body, category colours from `categoryColour.ts`, amounts marked `.mh-amount`, Disclaimer at the bottom."

## Brand

- **Name:** HelloMaal for the company, the product and the domain. Never write "Maal" alone in copy. The logo wordmark still reads "maal", lowercase, until HEL-199 replaces it.
- **Logo:** the `MaalLogo` component (`client/src/components/maal/MaalLogo.tsx`), a lowercase wordmark with eyes on the tip of the "l". Its ink follows the surrounding text colour, so it is near-black on light and off-white on dark; the eyes stay white with ink pupils. `MaalMark` is the compact mark. Static files: `public/logo.svg`, `public/favicon.png`.
- **Do not** recolour, stretch, outline or rotate the logo, or place it on a photo without a plain backing.
- **Brand colours:** page `#F8F9F6`, ink `#020109`, white, and teal `#0F8FA6` as the single accent.
- **Typefaces:** Lora for headings, Inter for everything else.
- **Imagery:** close-up natural textures; no stock people, no illustrations of money.
- **Clear space:** half the logo's height on every side.
- **Minimum size:** 20px high on screen. The sidebar uses 26px.
- **Voice:** plain, calm, educational. HelloMaal explains; it does not give financial advice.
