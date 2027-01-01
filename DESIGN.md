# HelloMaal design rules

The visual rules for every HelloMaal surface, written for coding agents and anyone building a screen. They describe the signed-off Figma file **HelloMaal · Unified design** (https://www.figma.com/design/BnjvVDFRHIi4nplmylslx3). Page 01 Foundations holds the variables, text styles, effect styles and base components.

**Source of truth.** For the signed-in app, this file and `client/src/glass.css` decide the look: Mahmoud approved the refined liquid glass look on 22 December 2026, and Figma still shows the version before it (10px corners, underline tabs, solid top bar). On 28 December 2026 he approved the simpler **Side panel** look, which replaces the white cards, Inter and the right-hand card column in the signed-in app. Take content from Figma, and take layout, type, corners, header, controls and glass from here. The homepage takes the same pill controls (HEL-357, `client/src/components/maal/landing/home.css`). The other public pages and sign-up keep the earlier look (10px buttons, solid Forest hero) until they are redesigned; rules that differ there say "public site".

| What | Where |
|---|---|
| Variables, text and effect styles, base components | Figma page 01 Foundations (node `1:75`) |
| App shell components (sidebar, top bar, tabs, Ask bar) | Figma page 18 App shell (node `93:30`) |
| App light tokens (`--mh-*`), shell, cards, buttons | `client/src/components/maal/home/home.css` |
| Standalone page frame (`.mp-*`) | `client/src/components/maal/page/page.css` |
| The simpler look: open sections, section titles, thin bars | `client/src/components/maal/app/look.css` |
| Folding sidebar, page panel (components, saved state) | `client/src/components/maal/app/Sidebar.tsx`, `SidePanel.tsx`, `sides.ts` |
| Corners, control fills, glass, shared segmented control, side panels, notices | `client/src/glass.css` |
| Glass bar, floating header, notices (components) | `client/src/components/maal/app/GlassBar.tsx`, `PageTop.tsx`, `Notice.tsx` |
| Dark palette and dark re-points | `client/src/theme-dark.css` |
| Public site chrome (floating nav, mobile menu, footer, `--hs-*` tokens) | `client/src/components/maal/site/` |
| Homepage sections and app card previews | `client/src/components/maal/landing/` |
| Welcome tokens (`--v2-*`) | `client/src/v2-landing.css` |
| Category and data colours | `shared/category-colours.mjs`, `client/src/components/maal/spending/categoryColour.ts` |
| Navigation and its icons | `client/src/components/maal/nav/sections.ts` |
| Fonts | `public/css/fonts.css` (self-hosted) |

## 1. Visual theme

Classy, not glossy. A calm editorial base: a warm off-white page with everything set straight on it, Lora hero lines, Instrument Sans for every number and for text in the app (Inter for text on the public site), and matte ink-green primary buttons. Colour comes from one restrained green family (ink, jade and sage). Category colours are kept for data. Public heroes sit on a dark Forest gradient with a faint engraved banknote pattern. Liquid glass is used on the few things that float above content or are being touched. Nothing glows.

Three rules hold the system together:

1. In the app, everything you tap is a pill or a circle, text fields are 14px, the page panel is 28px and floating panels are 20 to 24px. The public site keeps 10px controls, except the homepage, which uses pills.
2. Selection is shown with a sage fill (tabs, nav), a raised white segment (segmented controls) or a sage tint with an ink outline (tiles), never with a bright fill.
3. The page, the page panel and resting buttons are solid. Only what floats, or is being dragged, is glass.
4. In the app, a section is a bold title and its content, with no box round it. Space separates things, not lines or tiles. Say it in as few words as possible: no line that explains what a section or button is.

## 2. Colour palette

Use tokens, never hex values, inside the app. The token names below are the Figma variable names (collection "Colour", modes Light and Dark).

### Surfaces

| Token | Light | Dark | Use |
|---|---|---|---|
| `bg/page` | `#F8F9F6` | `#0B110F` | Page background |
| `bg/card` | `#FFFFFF` | `#121A17` | Cards |
| `bg/muted` | `#F1F2EF` | `#19231F` | Card headers, icon tiles, active sidebar item, secondary buttons |
| `bg/elevated` | `#FFFFFF` | `#1F2A26` | **Every pop-up**: dialogs, drawers, sheets, menus, popovers |
| `bg/highlight` | `#EEF2EF` | `#24302B` | Row hover, soft highlight |
| `bg/brand-tint` | `#DCE4DE` | `#26332D` | Selected tiles, Beta badge, summary tiles |
| `bg/inverse` | `#192C26` | `#F2F5F3` | Inverse surfaces |

### Text and lines

| Token | Light | Dark | Use |
|---|---|---|---|
| `text/primary` | `#192C26` | `#F2F5F3` | Body and headings. Also any text on `bg/brand-tint` |
| `text/secondary` | `#5F6B65` | `#A9B5AF` | Supporting text, inactive tabs |
| `text/tertiary` | `#667069` | `#8A9791` | Hints and empty values. AA on page and card only |
| `text/accent` | `#07583F` | `#DCE4DE` | Links, icons, chart lines |
| `text/positive` | `#0B6B4C` | `#7FD49B` | Gains |
| `text/negative` | `#C2412D` | `#F08C78` | Losses, errors |
| `text/on-primary` | `#FFFFFF` | `#0F1A16` | Text on primary buttons |
| `border/default` | `#E4E5E2` | `#24302B` | Hairlines |
| `border/strong` | `#A3ABA6` | `#7E8B85` | Input borders, Beta badge outline |
| `border/focus` | `#0B6B4C` | `#DCE4DE` | Focus ring |

### Actions and status

| Token | Light | Dark |
|---|---|---|
| `action/primary` | `#192C26` (ink green) | `#F2F5F3` |
| `action/primary-pressed` | `#0F1A16` | `#A9B5AF` |
| `action/secondary` | `#F1F2EF` | `#19231F` |
| `action/disabled` | `#E4E5E2` | `#24302B` |
| `status/positive` | `#0B6B4C` | `#7FD49B` |
| `status/negative` | `#C2412D` | `#F08C78` |
| `status/warning` | `#A86A12` | `#E8B45C` |

Primary is ink green `#192C26`, matte. Never pure black, and never a bright green. Anything drawn in ink must use `text/primary` or `action/primary` so it inverts in dark mode.

### Data, glass and pattern tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `chart/area top` → `chart/area bottom` | ink 12% → 0% | `#F2F5F3` 14% → 0% | Vertical gradient under line charts |
| `bg/heat 1–4` | `#E6ECE7` `#CFDAD2` `#9FB3A6` `#5F7A6A` | `#26332D` `#33443B` `#4D6657` `#79A08A` | Spending calendar heat levels |
| `text/on heat strong` | `#FFFFFF` | `#0F1613` | Text on heat level 4 |
| `--mh-soft` | `#E6ECE7` | `#26332D` | Secondary buttons |
| `--mh-tab-on` | `#DCE4DE` | `#3A4C43` | Chosen tab on a glass bar |
| `--mh-glass-bar` | white 74% → 62% | ink 70% | Header capsules, Ask bar, phone tab bar |
| `--mh-glass-menu` | white 82% → 74% | 84% | Menus, popovers |
| `--mh-glass-panel` | white 90% → 86% | 92% | Side panels, sheets, dialogs, notices |
| `--mh-scrim` | ink 20% | black 50% | Behind panels and dialogs |

**Sage primitives:** `sage/50` `#F4F6F4`, `sage/100` `#EEF2EF`, `sage/200` `#E6ECE7`, `sage/300` `#DCE4DE`, `sage/900` `#26332D`. **Jade:** `jade/700` `#07583F`, `jade/600` `#0B6B4C`, `jade/400` `#3FA57A`, `jade/300` `#7FD49B`. **Ink:** `ink/950` `#0F1A16`, `ink/900` `#192C26`. **Forest:** `forest/950` `#0E1B16`, `forest/800` `#12382C`, `forest/600` `#1C5A43`. The old lime tint is gone, from the logo too since 30 December 2026; do not bring back `#C3E7A6`.

**Category and data colours.** The 18 spending groups keep their tested light and dark colours in `shared/category-colours.mjs`. Use them for category tiles, icons and donuts, account-type squares and the investments treemap, through `catColour()`, `catVars()`, `dataColour()` and `dataVars()` in `spending/categoryColour.ts`. Never hard-code a category hex. Colour is never the only cue: every category visual also has a name, an icon or a legend. Everything that is not categorical (single-series lines, progress bars, gauges, score bars) uses `text/accent`. One exception: on Goals, a goal that is behind has an amber (`--mh-warn`) bar, always with a clock beside its percent.

**Contrast.** All text passes WCAG AA in both modes: 4.5:1 for body text, 3:1 for large text (24px, or 19px semibold) and for icons and input borders. Check text on glass against the busiest thing that can scroll behind it. Disabled controls are the only exception.

## 3. Typography

**Signed-in app** (28 Dec 2026). `--mh-serif` is Lora, `--mh-sans` is Instrument Sans and `--mh-num`, the number font, is Instrument Sans too, all self-hosted.

**Numbers are Instrument Sans at every size, in the app and on the public site** (Mahmoud, 30 Dec 2026). A figure uses `--mh-num` (app), `--hs-num` (public) or `--num` (admin), never the serif. Digits, `$` and `%` inside Lora or Inter text come from it by themselves: `public/css/fonts.css` gives those characters to Instrument Sans.

| Use | Style |
|---|---|
| Page title | Instrument Sans 600, in `PageTop` |
| Section title | `.mh-title`: Instrument Sans 600, 17/24, sentence case |
| Big and medium figures | Instrument Sans 500 (`--mh-num`), no tracking |
| A hero line in words | Lora 500, tracking about −3.5% |
| Rows, body, buttons | Instrument Sans 400 to 500, 15px |
| Secondary details and labels | 13px (12px in a chip or a tight line) in `text/secondary`, never capitals |

**Eight text sizes** in the signed-in app: 12, 13, 15, 17, 20, 26, 34 and 48px, plus 11px for the phone tab bar and chart labels only. A page's one big amount is `--mh-size-figure` (34px on a phone, 48px on a computer) and its title `--mh-size-title` (26px, 34px). Text boxes keep at least 16px on phones, or iPhones zoom in. `scripts/check-design-scale.js` fails on any other size in a style file; it does not read sizes typed in TSX.

Names, dates and other secondary text stay on one line and end in an ellipsis; the layout comes before the full wording. The table below is for the public site and Figma.

| Style | Font | Size / line height | Tracking | Use |
|---|---|---|---|---|
| Display/XL | Lora Regular | 64/68 | −2.5% | Public hero headline |
| Display/L | Lora Regular | 44/50 | −2% | Public section headings |
| Display/M | Lora Regular | 30/36 | −1.2% | Page titles, card titles in the app |
| Heading/S | Inter Semi Bold | 19/24 | −0.6% | Sub-headings, dialog titles |
| Heading/XS | Inter Semi Bold | 16/22 | −0.3% | Small headings, list group titles |
| Body/L | Inter Regular | 17/26 | −0.2% | Lead paragraphs |
| Body/M | Inter Regular | 15/22 | 0 | Default body and UI text |
| Body/M Strong | Inter Medium | 15/22 | 0 | Active tab, active nav, emphasis |
| Body/S | Inter Regular | 13/18 | +0.1% | Secondary details |
| Label/Eyebrow | Inter Semi Bold, uppercase | 11/14 | +6% | Eyebrows and card labels |
| Number/XL | **Instrument Sans Medium** | 48/52 | 0 | Hero figures (net worth, balance) |
| Number/L | **Instrument Sans Medium** | 32/36 | 0 | Card figures |
| Number/M | Instrument Sans Medium | 17/22 | 0 | Figures in rows and tables |
| Legal/Disclaimer | Inter Regular | 12/18 | +0.1% | Disclaimer and fine print |

- Money figures are Instrument Sans Medium. In lists, tables and anything that counts or changes they are `font-variant-numeric: tabular-nums`, so amounts line up; one big figure on its own keeps its natural widths. Cents are set smaller than dollars.
- The change next to a hero figure is plain text in `text/positive` or `text/negative`, not a coloured pill. Tables may use a tinted change pill (7% tint).
- On the public site Lora headings are regular weight, never bold. Set the font and weight explicitly, because the base `h1` to `h4` rule in `globals.css` still applies the legacy font at weight 800.
- On redesigned surfaces do not use Tailwind's `bg-primary`, `text-primary` or `font-display`, Space Grotesk, Bricolage Grotesque or the old orange `--primary`.

## 4. Components

Figma node IDs are given so you can inspect the source.

| Component | Rules |
|---|---|
| **Button** (`2:72`) | Pill (`--mh-radius-control`). Large 52px, Medium 44px high. Primary: `action/primary` fill, `text/on-primary` label, matte. Secondary: sage `--mh-soft` fill, no border. Ghost: text only. One primary per view where possible. The Forest card in the app has one glass button. Public site: 10px radius |
| **Icon button** | 44px target, circle, 20px lucide icon, flat until hover. Pressed state fills `bg/brand-tint` |
| **Input** (`3:30`) | One shared field for every form: `client/src/components/maal/form/Field.tsx`. 52px high, 14px radius (`--mh-radius-field`), `border/strong` 1px. The label is a real `<label>` **inside** the empty box in hint grey at 15px; in use or filled it shrinks to 12px at the top of the box over 0.15s and stays, so a filled box always says what it is. Selects and dates always show a value, so their label is always at the top. Units sit in the label ("Deposit %", "Vesting period (months)"); dollar boxes show "$" once there is a figure. Hint below. Number boxes take digits, commas and one decimal point (and a minus where a balance can be overdrawn); anything else is left out as it is typed or pasted, the border turns `text/negative` and "Numbers only" shows under the box until the next number or for 4 seconds. A box in a table or row that already names it uses `bare`: no label, 44px. Focus: the 1px border turns ink; no ring and no glow. Search boxes are pills. Errors are validated inline as you go, with the message in `text/negative` |
| **Chip, segmented control** (`3:35`, `3:36`) | Pills. The chosen segment is a raised `--mh-thumb` pill on a `bg/muted` track, and it slides to the new choice. The look is shared in `glass.css`: add a new control's class to that list instead of styling it again |
| **Section tabs** (`93:237`) | A glass capsule under the page title. Chosen tab: `--mh-tab-on` pill, Body/M Strong. The title scrolls away and the capsule sticks 12px from the top. From 768 to 1239px it takes its own row under the title and scrolls away, while the actions stay. On phones it sits under the title, scrolls sideways and brings the chosen tab into view |
| **Sidebar** (`93:31`) | 250px, on the page with no edge, groups separated by space. It lists the areas only: the pages inside Spending, Investments and Equity are the section tabs and are not repeated here. Its own button, beside the logo, folds it to a 76px icon rail; resting the pointer on the rail, or tabbing into it, opens it over the page with the button beside the logo again. Only a touch screen shows the button on the rail, under the logo. The choice is saved on the device. Active item: `--mh-soft` pill, `text/primary` Body/M Strong. The app-wide Beta badge sits beside the logo |
| **Header** (`93:207`) | Page title, then two capsules: section tabs left, actions right (privacy eye, gift, +, gear, avatar last). HelloMaal AI is the Ask bar in the sidebar, open or folded, so it is not repeated here. On Home, once the net worth figure has scrolled away, it sits in its own capsule before the actions (`useDockedFigure` in `app/DockFigure.tsx`), and in place of the logo on phones; pressing it goes back to the top. The buttons that fold the two sides are on the sides themselves, never here. The page scrolls under the capsules; there is no full-width bar. Phones show the logo and a short action capsule. Render it with `PageTop`; pages never draw their own |
| **Privacy button** (`763:11196`) | In the action capsule on every page, desktop and mobile. Off: open eye. On: the eye closes and the button fills. Tooltip "Hide amounts" / "Show amounts", `aria-pressed` |
| **Ask HelloMaal bar** (`93:196`) | On every signed-in page. 44px glass pill, placeholder in `text/secondary` |
| **Bottom tab bar** (`93:238`) | Mobile only. Floating glass pill inset 12px, five tabs ending in More (which opens every other area). The chosen tab has a sage fill |
| **Section** (app) | `.mh-card` keeps its markup, but `look.css` draws it as an open section: no fill, line or shadow. Title `.mh-title`. A link to the full page is a chevron after the title |
| **Page panel** (app) | `PanelLayout` puts the main column left and the panel right, 326px wide, from 900px of page width; narrower, the panel's sections follow the main column. Each `PanelSection` folds to a line with its icon and title. A closed line never shows a figure (Mahmoud, 30 Dec 2026); the figure is first in the open section, with its word beside it ("$288 left"). "Hide panel" is the panel’s last line, under the sections and always in sight, never on a section’s line. It folds the panel to a slim strip, one icon and word for each section, no figures, and "Show" in the same place; pressing a section’s icon opens the panel there. What is folded is saved on the device. Put supporting content there, never the page's main task or a warning. Show a figure once: pass `figure` only when the section’s detail doesn’t already show it, and don’t pass a count of a list that is right there. |
| **Intro** (app) | What a page shows before it has anything of the member's, and the top of a coming-soon page: `Intro` in `app/Intro.tsx`. Open on the page, words left and an `Example` right (stacked on phones): a Lora 34px headline, one line, one ink button and at most one sage one. The example is drawn like the page panel, uses made-up figures and always carries the Example badge. No photo and no Forest panel (Mahmoud, 30 Dec 2026). The forecast setup screens show the `Example` alone beside each step, from 960px |
| **Card** (`3:43`), public site and pop-ups | `bg/card`, 1px `border/default`, `Elevation/Card` soft lift in light mode, padding 20px (16px on phones). Cards 16px radius; public marketing cards 20px. Header row on `bg/muted` where a card has one |
| **Small card in a card**, public site and pop-ups | 14px radius. Small cards inside the same main card share one size (for example the HelloMaal Score tiles are 108px high) |
| **Selected tile** | `bg/brand-tint` with a 1.5px ink outline. The HelloMaal Score tile always has the 1.5px outline |
| **Highlight card** (`3:47`) | At most one per screen, for the single most important item |
| **Dialog, drawer, sheet, menu** | Dialogs and side panels are `--mh-glass-panel`, 24px radius. From 768px a side panel floats 12px in from the screen edges; on phones it is a sheet. Menus are `--mh-glass-menu`, 20px radius, with 14px rows. Cards and fields inside stay solid |
| **Notice** | `--mh-glass-panel`, 20px radius, at the **top right of the screen** (16px in), above everything. The close button is at the notice's top right. It goes by itself after 4 to 8 seconds. Use `toast()` from sonner or `Notice` from `app/Notice.tsx`; never place one by hand. One raised inside a side panel that traps focus uses `inPanel`, which keeps it under that panel's header |
| **Badge** (`747:287`) | Pill, 26px high, `bg/brand-tint` fill, `text/primary`, `border/strong`. See feature labels below |
| **Disclaimer** (`3:51`) | Mandatory on every page, including flows and dialogs that fill the screen. Never edit the wording |
| **Amount** | Put `.mh-amount` on every money figure so privacy mode hides it |

**Feature labels.** One app-wide **Beta** badge sits beside the logo in the sidebar and in the mobile top bar until legal sign-off; then both are removed. On a phone, Home shows the trial chip ("9 days left") in its place while a trial runs. Do not add per-feature Beta badges, except Zakat and Estate planning, which keep their own. Unbuilt features show **Soon** ("Coming soon" in page copy) and are not clickable through to empty screens. A feature may carry no label only when it is fully built and legal-approved.

**Icons.** `lucide-react` line icons only, 1.75 stroke (one rule in `app/look.css` sets it), at 12, 14, 16, 18, 20, 22 or 24px (inside a logo or category tile they scale with the tile). Spending is the wallet everywhere, the Income fund is the sprout and Zakat the hand with coins. Feature icons sit in a `bg/muted` tile in `text/accent`. Every icon means something: never use dots, blobs or generic shapes as decoration or status. Category icons come from `spending/breakdown/icons.ts` and `spending/overview/categoryIcons`.

**Bank logos.** `InstitutionLogo` for supported Australian institutions; letter tiles otherwise.

**Dialogs, menus and selects.** Build on the Radix-based components in `client/src/components/ui/` and restyle them with the tokens above.

**Wording.** The AI is "HelloMaal AI"; never "advisor" or "advice" in interface copy. The Home tab is "Ask". Use "Personalise your answers" for AI memory and custom instructions.

## 5. Layout, spacing and radius

- **Spacing scale, signed-in app:** 4, 8, 12, 16, 20, 24, 32, 40, 48. When a value falls between two steps, take the smaller. 1 to 3px is for fine-tuning only. Larger numbers are allowed only as room for something that floats or is drawn inside, such as a chart's axis. The public site keeps `space/*`: 4, 8, 12, 16, 24, 32, 48, 64, 96.
- **Shared spaces** (`home/home.css`): `--mh-page-top` from the header to the content (24px, 20px on phones), `--mh-section-gap` between sections (40px). Every page starts at the same height and the same left edge, the gutter. A section, table or toolbar never adds its own side padding.
- **No negative margins.** If two things sit too far apart, change the gap. The one exception is a row whose hover colour reaches past its text: pull it by `--mh-bleed` (8px) and pad it by the same. Marks placed by percentage are centred with `translate: -50% -50%`.
- **Lines:** a hairline (`1px solid var(--mh-line)`), a field border (`1px solid var(--mh-line-strong)`) and a focus ring (`2px solid var(--mh-focus)`). A selected tile keeps its 1.5px ink outline.
- **Tap areas:** at least 44px on phones and 32px on computers. The control can look smaller: `app/tap-areas.css` grows the area you can press, so add a small control's class there. Links inside a sentence are the exception.
- **The check:** `node scripts/check-design-scale.js` counts off-scale spaces, typed corners and negative margins in the app's styles, and fails in CI when a count grows. Add `--list` to see them.
- **Shell:** desktop has the folding sidebar (250px or 76px), the floating header and content at the gutter (`--mh-gutter`, 16px on phones up to 40px). Sidebar, page and panel are one frame, 1720px at most (`--as-frame-w` in `shell.css`), **centred** in the window, so a large screen or a zoomed-out browser keeps everything in place with equal space either side. Never position page content from the window's edge. Mobile has a 64px top bar, content padded 16px, and the floating bottom tab bar. Frames are designed at 1440px and 390px.
- **Radius scale (app, `glass.css`):**

| Token | Radius | Use |
|---|---|---|
| `--mh-radius-control`, `--mh-radius-nested` | full | Buttons, icon buttons, chips, segmented controls and their segments, badges, tabs, nav items, Ask bar |
| `--mh-radius-field` | 14px | Text fields, selects, text areas |
| `--mh-radius-sm` | 14px | Small cards inside a main card |
| `--mh-radius-tile` | 12px | Icon tiles, logo tiles |
| `--mh-radius-cell` | 10px | Calendar days, market tiles |
| `--mh-radius-mark` | 4px | Checkboxes, chart bars, colour swatches |
| `--mh-radius-item` | 14px | Rows in a menu or list |
| `--mh-radius` | 16px | Cards in pop-ups and on standalone pages |
| `--mh-radius-menu` | 20px | Menus, popovers, notices |
| `--mh-radius-panel` | 24px | Side panels, sheets, dialogs, the AI message box |

- The public site keeps 10px controls, a 16px nav and 20px marketing cards. On the homepage, controls and the nav are pills, product panels are 28px and the Ask and Grow panels are 32px.
- Use the tokens, never a number, so the shape can change in one place.
- **Navigation** areas (Track, Services, Calculators, Account) are defined in `nav/sections.ts`. Spending sub-pages use the non-nested `app.spending_.<page>.tsx` route convention. Navigation never links to the page you are on.

## 6. Depth, glass and pattern

**Light mode.** Surfaces separate with the hairline border plus the very soft `Elevation/Card` lift (0 1 2 at 4% and 0 8 24 −4 at 5%, ink). Floating layers carry their own lift in the glass tokens.

**Dark mode.** Elevation is shown by getting lighter, one step per level: page `#0B110F` → card `#121A17` → muted `#19231F` → elevated `#1F2A26`. Every pop-up (dialog, drawer, sheet, menu, popover, modal) uses its glass token (or `bg/elevated` where it is solid), never `bg/card`, so it is lighter than what is behind it. Never put a surface darker than the one beneath it.

**Liquid glass.** One material in three strengths, set in `glass.css`. Each has a fill, a backdrop filter and an edge: `--mh-glass-bar*`, `--mh-glass-menu*` and `--mh-glass-panel*`. The larger the surface and the more text on it, the more solid it is. Use it only on things that float or are being touched:

- **Bar:** the header's two capsules, the Ask HelloMaal bar, the phone action capsule and tab bar. Wrap them in `GlassBar`. In Chrome and Edge the rim also bends what passes behind it; Safari and Firefox show the same bar without the bend.
- **Menu:** menus, popovers, the ⌘/ quick-ask palette, and the Zakat total and Forecast compare bars. The transaction selection bar is solid ink.
- **Panel:** side panels, sheets, dialogs and notices.
- **Chart tracker:** the small bead on the line while a finger or pointer is on the chart.
- **Added to Home:** the drop that lands on a chart in HelloMaal AI when it is added to Home (`GlassBar`). It goes after 2.6 seconds.
- **One button** on the green Forest card.

The page, cards, resting buttons, inputs, tables and the sidebar are **never** glass, and never put glass inside glass. The public site's floating nav and mobile menu keep the earlier recipe (`--hs-*`: 20px blur, white hairline).

It is plain CSS `backdrop-filter`. The "Liquid Glass UI" kit is not used: its bars redraw a picture of the page on every scroll step, which was slow in testing, and it adds about 156 KB to the download.

There is no reduced-transparency fallback, so the glass itself must pass:

- Text on glass uses `text/primary`, `text/secondary` or `text/accent` only, never `text/tertiary`.
- Measure contrast with the busiest thing the page can scroll behind it (Forest cards, photos and charts), in light and dark: 4.5:1 for text, 3:1 for icons.

**Forest background** (`15:213`). A dark gradient, `#0E1B16` → `#12382C` → `#1C5A43`, that stays dark in both modes so white text reads. Use it for public heroes, the sign-up side panel and Forest promo cards only.

**Guilloché pattern** (`637:284`). An engraved banknote-style line rosette, laid over Forest at 12% opacity on the right edge, clear of text. It replaced the old lime and jade glows: do not add glows.

## 7. Charts

- **Line charts:** a 2px `text/accent` line with a vertical `chart/area top` → `chart/area bottom` gradient underneath, and an accent dot on the end point. No chart junk, light gridlines in `border/default` at most.
- **Tracker:** a 20px glass bead on the line and a thin vertical line. The date and value sit in a small label **below** the plot, so nothing covers the graph (`ChartBead` and `ChartTip` in `home/ChartTip.tsx`).
- **Spending calendar:** day cells use heat levels by amount spent: `bg/heat 1` under $50, `2` from $50, `3` from $150, `4` from $500 (with `text/on heat strong`).
- **Monthly bars** (`home/MonthBars.tsx`): vertical bars by month, wide and rounded, sage (`--mb-rest`) with the chosen or latest month in solid accent (`--mb-on`). No track, grid or trend line. An average is a dashed line with its figure. The month’s amount shows on hover or focus; pressing a bar chooses the month. A negative month is a red tint. In privacy mode every bar is the same height. Use the two colours for any other bars by period.
- **Comparison line:** dashed, 1.5px `text/secondary`, for a usual month (`shared/usual-month.mjs`) or money paid in. The tracker label adds its figure in lighter type. Money paid in moves in steps, and the gap to the balance is shaded, accent for a gain and `text/negative` for a loss (`InvestChart` `base`).
- **Finish handle:** on a goal's full page the end of the projection is an accent handle to drag, with the arrow keys as well, and the monthly slider under the chart moves with it. Nothing is saved until Save.
- **Spending map** (`spending/overview/SpendMap.tsx`): one rounded shape split by 2px gaps, each block its category colour at 30% on the page, name top left and amount bottom left. Pressing a block opens its subcategories and filters the transactions under it. Amounts under 5% share one block. A category with nothing to split is only marked. In privacy mode every block is the same size. It is the second view of Categories; the list opens first.
- **Category charts** (donuts, category tiles, treemaps, account-type squares) use the category colours. Everything else is monochrome accent.
- **Gauges, progress and score bars:** `text/accent` on a `bg/muted` track. Bars in the app are 4px high.
- Hand-built SVG only (`home/AreaChart.tsx`, `invest/InvestChart.tsx`, `spending/reports/charts.tsx`). Do not add a chart library.
- Give every chart a text summary in `aria-label` and hide decorative parts with `aria-hidden`.

## 8. Privacy mode and motion

**Privacy mode** (Figma page 35, `761:51249`). Hides the member's own amounts app-wide (`maal-privacy` and `html[data-privacy="on"]`, read with `usePrivacy()` from `home/prefs.ts`).

- **Toggle:** the privacy button in the top bar on every page, desktop and mobile (see section 4). Home's Net worth ⋯ menu has the same item, reading "Hide amounts" or "Show amounts".
- **What hides:** the member's own money: balances, $ and % changes (the trend arrow blurs with its change), calendar days, transaction amounts, holding values and goal amounts. Every such figure carries `.mh-amount`. Text keeps its colour and is blurred: 9px for figures of 24px and up, 6px for small figures. Screen readers hear "Hidden".
- **What stays visible:** public figures: share prices and their per-share change, market indices, allocation percentages and scores.
- **Charts** of the member's own money go flat: a plain line with no area, no end dot, axis values blurred and no hover read-out.
- **Copy** that quotes an amount drops it while privacy is on (for example "Adds your portfolio to net worth").
- **Inputs:** prefilled money fields are blurred (5px) until focused.
- **Status cue:** a jade eye-off icon beside the Net worth ⋯ button. Never a coloured dot (this replaces the red `.mh-dots[data-flag]` dot in `home.css`).
- Keep amounts out of `aria-label` and `title` text in privacy mode too.

**Simple and Full view.** One switch at the top of the gear menu (`maal.view` and `html[data-view="simple"]`, read with `useView()` from `home/prefs.ts`). Full is the default and new members choose in `/welcome`. Never call them Lite, Pro, Basic, Beginner or Advanced.

- Simple hides and never removes or blocks. Navigation entries carry `level: "full"` in `nav/sections.ts` and move under More: at most seven sidebar rows, and three Spending tabs. The phone tab bar is the same in both.
- A page listed under More still opens by address or link, with one line under its title: "Part of Full view. Switch".
- Home keeps net worth, spending, left to spend, one next step, set up and any widgets the member saved. Financial health drops the weights, the method and dismissed steps. A new forecast asks three questions.
- Hide a block by reading `useView()`, so it doesn't load its data either.

**Motion** (rules board `763:287`).

| Speed | Duration | Use |
|---|---|---|
| Fast | 0.15s | Hover, press, toggles, tooltips, and exits of menus and notices |
| Base | 0.2s | Menus and popovers opening, chosen tab or segment sliding, notices in, privacy blur |
| Max | 0.3s | Sheets, drawers and dialogs. Nothing runs longer, except the signature motions below |

- Enter with ease-out `cubic-bezier(0.2, 0, 0, 1)`; leave with ease-in `cubic-bezier(0.4, 0, 1, 1)`, one step faster than the entrance.
- Menus and notices travel 8px or less; sheets and drawers slide from their own edge. Prefer fades over movement.
- No looping or decorative motion. The skeleton shimmer and the turning banknote pattern in HelloMaal AI run only while something loads. Charts appear without drawing in.
- **Signature motions** are the only exceptions to the 0.3s limit (Mahmoud, 22 Dec 2026). Each plays once, in under 3 seconds (the film runs 26; Goal reached holds its last frame a moment longer), and marks something that happened. Use `motion/usePlayOnce.ts` for the clock and `shared/motion.mjs` for the figures, so a count always ends on the exact number. Don't add another without sign-off:
  - *Accounts add up*: homepage, "All-in-One Net Worth". Engraved account cards are dealt one at a time and the total recounts.
  - *A question answered*: homepage, the Ask section. It plays again when the visitor taps the other example question.
  - *Score reveal*: the free score result, and the first time a browser shows the score on Financial health.
  - *Goal reached*: a goal's own card on Goals, when it goes from open to 100%.
  - *Homepage product cards* (Mahmoud, 22 Dec 2026): one per product line, in `landing/HomeCards.tsx`, `landing/FeatureCards.tsx` and `landing/HomeScenes.tsx`. Spending sorts into categories, the allocation ring draws, RSUs vest, the forecast draws (then moves in 0.3s as each decision is switched), goals fill, the score's five rings fill, zakat adds up, documents file, and the will questionnaire ticks off. Figures come from `shared/home-sample.mjs`, checked in `test/home-sample.test.js`.
  - *Homepage film*: three questions typed into Ask HelloMaal and answered, in 26 seconds. One movement at a time, and the picture stops still on each answer so it can be read. Starts muted when it is on screen, plays once and rests on the logo. It always has pause and sound buttons.
- **Small confirmations** (Mahmoud, 22 Dec 2026) may take up to 0.6s: step done, document filed, chart added to Home, the budget bar after adding a transaction, and the waitlist button. The marks live in `motion/Marks.tsx`. The privacy eye closes in 0.2s with the blur.
- `prefers-reduced-motion: reduce` makes everything change instantly: no slides, scaling, parallax, shimmer or smooth scrolling, and the privacy blur switches without a fade.

## 9. Do and don't

Do:

- Keep chrome in ink, sage and white; spend colour on data.
- Keep focus visible on buttons, links and other controls: a 2px `border/focus` outline with a 2px offset. Text fields show an ink border instead.
- Give every control its tap area (section 5), and use the shared field (section 5, Input) for every form.
- Run a contrast check on every new screen in light and dark, including text on glass and on `bg/brand-tint`.
- Write Australian English with Australian context: AUD, ATO, super, DD/MM/YYYY.
- Use the placeholder people **Alex Morgan** (partner Sam Morgan, Surry Hills NSW, `alex.morgan@example.com`) in examples, previews and mocks.
- Show "Coming soon" for anything not built yet. Claim nothing the app does not do.

Don't:

- Don't name reference apps, or a partner whose NDA or agreement says not to. The repository is public. Naming data, AI and other providers is fine when it helps (Mahmoud, 28 Dec 2026).
- Don't use pure black, bright green, teal, orange or the old lime tint for chrome.
- Don't use glass on the page, cards, resting buttons, inputs or the sidebar.
- Don't hard-code a corner size or a glass recipe in a feature file; use the tokens.
- Don't place a notice anywhere but the top right of the screen.
- Don't show the same figure or link twice on one page, whether its panels are open or folded. The same goes for a job: one button or flow for each thing a person can do. A section's ⋯ menu leaves out what already has its own button on the page, and one topic has one home (markets are on Market watch). With a mouse, a section's HelloMaal AI button shows only while the section is in use.
- Don't add glows, glossy gradients or sparkle decoration. The Forest gradient and guilloché are the only decorative surfaces.
- Don't put a pop-up on `bg/card` in dark mode.
- Don't recommend new interest-bearing products in copy. Partner products are display and link-out only.
- Don't write "Australian-built" or similar slogans.
- Don't commit reference screenshots.

## 10. Figma to code map

Use these variables rather than inventing new names. Colours live in `home.css` and `theme-dark.css`; corners and glass live in `glass.css`.

| Figma token | Current CSS variable | Light → new value |
|---|---|---|
| `bg/page` | `--mh-bg` | `#F8F9F6` (unchanged) |
| `bg/card` | `--mh-card` | `#FFFFFF` (unchanged) |
| `bg/muted` | `--mh-chip`, `--mh-hover` | `#F1F2EF` |
| `border/default` | `--mh-line` | `#E4E5E2` (unchanged) |
| `border/strong` | `--mh-line-strong` | `#A3ABA6` |
| `text/primary` | `--mh-ink` | `#192C26` |
| `text/secondary` | `--mh-muted` | `#5F6B65` |
| `text/tertiary` | `--mh-faint` | `#667069` |
| `action/primary`, `text/on-primary` | `--mh-btn`, `--mh-btn-ink` | `#192C26`, `#FFFFFF` |
| `bg/brand-tint`, `text/primary` | `--mh-badge`, `--mh-badge-ink` | `#DCE4DE`, `#192C26` |
| `text/positive` | `--mh-good` | `#0B6B4C` |
| `text/negative` | `--mh-bad` | `#C2412D` |
| `text/accent` | `--mh-chart`, `--mh-spark` | `#07583F` (no separate AI colour) |
| `chart/area top` | `--mh-chart-fill` | ink at 12% |
| `radius/button` | `--mh-radius-control` | full (Figma still shows 10px) |
| `bg/glass*`, `border/glass` | `--mh-glass-bar*`, `--mh-glass-menu*`, `--mh-glass-panel*` | see section 6 |
| `bg/elevated`, `bg/heat 1–4`, `border/focus`, `status/warning` | `--mh-elevated`, `--mh-heat-1` to `--mh-heat-4`, `--mh-focus`, `--mh-warn` | |

Dark values come from the Dark column in section 2. Landing pages (`--v2-*`) follow the same mapping, with `--v2-accent` becoming `text/accent`.

## 11. Agent prompt guide

When asked to build or change a screen:

1. Read this file, then find the screen in Figma (page list in the file) and the nearest existing page in `client/src/components/maal/`. Copy the code structure and the shared controls; take content and layout from Figma.
2. Render inside the app shell so the `--mh-*` tokens apply. For a standalone page use the `.mp` frame in `page/page.css`.
3. Use tokens for every colour. If a token from section 10 does not exist yet, add it with its light and dark value; do not hard-code the hex in a component.
4. Add new CSS to a feature-scoped file next to the component, with its own prefix. Do not edit `globals.css`. A change that every page should get goes in `app/look.css`.
5. Put `.mh-amount` on every money figure and keep amounts out of labels in privacy mode.
6. Add the `Disclaimer` component.
7. Preview with `node scripts/preview-static.js` and check 1440px and 375px in light and dark, including contrast on glass.

A short brief that works: "Build <screen> in the app: `PanelLayout` with the main content left and supporting sections folding on the right, open sections with `.mh-title` and no boxes, one ink-green primary pill button and sage secondary pills, the shared floating header (`PageTop`), Instrument Sans 15px body, Lora 500 figures, as few words as possible, accent line charts with a fading area, category colours from `categoryColour.ts`, pop-ups on the shared glass tokens, notices top right, amounts marked `.mh-amount`, Disclaimer at the bottom."

## 12. Brand

- **Name:** HelloMaal for the company (HelloMaal Pty Ltd), the product and the domain. Never write "Maal" alone in copy.
- **Logo** (30 December 2026, replaces the eye-and-arrow on lime): the lockup is the app icon plus the "HelloMaal" wordmark. The app icon is a heavy lowercase a whose top corner is a rising arrow, off-white `#F8F9F6` on a Forest tile: flat `#12382C` in the interface, the Forest gradient (`#0E1B16`, `#12382C` at 55%, `#1C5A43`, 160°) on the home screen icon. The two colours are **never tokenised** or bound to theme variables, and nothing else recolours the logo. On a Forest surface and in the dark theme the icon flips to an off-white tile with a Forest a, through the `.hm-logo-tile` and `.hm-logo-a` classes (public nav, sign-in panel, checkout panel, brief covers, every dark-theme page, dark emails), because a Forest tile disappears on a dark page. The wordmark uses `text/primary`, or white on Forest. In code, `MaalLogo.tsx` and `views/partials/v2-logo.ejs` draw the lockup, `MaalMark.tsx` and `views/partials/hm-mark.ejs` the icon alone, and `node scripts/build-brand-images.js` rebuilds the favicons, touch icon, social preview (`public/images/og.png`) and the two email logos from the same vectors. The two tab icons (`favicon.png` and `favicon-32.png`, shown at 16 and 32px) use their own drawing with wider cuts beside the arrow (`TAB_MARK` in that script); everything larger uses the main drawing. The help centre keeps its own copies in `help-site/assets/`.
- **Base unit and clear space:** the base unit is the app icon's height. Keep clear space of half the base unit on every side of the icon and the lockup.
- **Minimum size:** app icon 24px. Use the full lockup only when it is at least 120px wide; below that, use the app icon alone.
- **Do not** recolour, stretch, outline, rotate or add effects to the logo, or place it on a photo without a plain backing.
- **Colours:** ink green `#192C26`, page `#F8F9F6`, white, sage `#DCE4DE`, jade `#07583F`, Forest `#0E1B16` → `#1C5A43`.
- **Typefaces:** Lora for headings, Instrument Sans for every number, Inter for everything else on the public site and Instrument Sans in the signed-in app.
- **Pattern:** the guilloché rosette on Forest, at low opacity.
- **Imagery:** close-up natural textures, Unsplash free licence, credited in a code comment. No stock people and no illustrations of money.
- **Voice:** plain, calm, educational. HelloMaal explains; it does not give financial advice. Full voice guide, banned words and before/after examples: [docs/brand/VOICE.md](docs/brand/VOICE.md).
