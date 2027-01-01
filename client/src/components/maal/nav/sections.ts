// App navigation (2026-11-15): Track · Services · Account.
// 2026-12-03 (HEL-196): Zakat moved to Services as Soon; the Calculators group,
// Purification and Roadmap are gone. HEL-192: ID protection left the nav and
// CFP sessions + Financial planning merged into "Planner sessions".
// Research and Radar pages are retired (launch cleanup, 15 Dec 2026): their
// routes redirect to HelloMaal AI, which covers both.
// Each Track area groups the existing pages that belong to it; the shell shows
// those pages as tabs at the top of the content (SectionTabs).
// Every sidebar item carries a lucide line icon that says what it is about
// (2026-11-23); `soon` items show a muted "Soon" tag and open the shared
// ComingSoonPage (components/maal/coming-soon).

import {
  House, Sprout, ChartPie, ChartColumn, Binoculars, Gauge, Target, HeartPulse,
  ScrollText, Receipt, NotebookPen, HandCoins, Archive, Wallet, 
  Sparkles, type LucideIcon,
} from "lucide-react";

/** "full": Simple view lists this under More. The page itself always opens (Simple hides, it never blocks). */
export type Level = "full";

/** `hash` links to a section of the page at `to` (used until a tab gets its own route). */
/** `activeFor` lists extra path prefixes that also highlight this tab (e.g. detail pages). */
export type SubPage = { to: string; label: string; hash?: string; icon?: LucideIcon; soon?: boolean; activeFor?: string[]; level?: Level };
export type Area = { key: string; label: string; to: string; pages: SubPage[]; icon: LucideIcon; soon?: boolean };

export const TRACK: Area[] = [
  { key: "home", label: "Home", to: "/app", icon: House, pages: [] },
  {
    key: "spending", label: "Spending", to: "/app/spending", icon: Wallet,
    pages: [
      // Session 2 (Spending) tab set. Cash and Debts moved to Invest.
      // Stage 3 Spending (Figma 167:14312): six tabs in this order.
      { to: "/app/spending", label: "Overview" },
      { to: "/app/transactions", label: "Transactions" },
      { to: "/app/spending/budget", label: "Budget" },
      { to: "/app/spending/recurring", label: "Recurring", level: "full" },
      { to: "/app/spending/categories", label: "Categories", level: "full" },
      { to: "/app/spending/reports", label: "Reports", level: "full" },
    ],
  },
  {
    key: "invest", label: "Investments", to: "/app/invest", icon: ChartPie,
    pages: [
      // Session 3 (Invest) tab set: Overview, Holdings, Market watch first.
      { to: "/app/invest", label: "Overview" },
      { to: "/app/invest/holdings", label: "Holdings" },
      { to: "/app/invest/market-watch", label: "Market watch", activeFor: ["/app/invest/holding"] },
      // Super, Property, Cash, Debts, Other assets and Net worth moved to
      // Home › Accounts (Stage 3 Accounts, Figma page 22). Portfolio plan is
      // retired (Stage 3 Investments: three tabs, Figma 180:9565).
    ],
  },
  {
    key: "equity", label: "Equity", to: "/app/equity", icon: ChartColumn,
    pages: [
      { to: "/app/equity", label: "Overview" },
      { to: "/app/equity/portfolio", label: "Portfolio" },
    ],
  },
  {
    key: "forecast", label: "Forecast", to: "/app/forecast", icon: Binoculars, pages: [],
  },
  { key: "credit-score", label: "Credit score", to: "/app/credit-score", icon: Gauge, soon: true, pages: [] },
  { key: "goals", label: "Goals", to: "/app/goals", icon: Target, pages: [] },
  { key: "financial-health", label: "Financial health", to: "/app/financial-health", icon: HeartPulse, pages: [] },
  { key: "vault", label: "Vault", to: "/app/vault", icon: Archive, pages: [] },
];

// Stage 3 app shell (Figma App / Sidebar 93:31, signed off 6 Dec): a flat list
// in groups split by space, no group labels. It lists the areas; the pages
// inside Spending, Investments and Equity are the tabs at the top of the page
// and are not repeated here (Mahmoud, 30 Dec: nothing shown twice). Settings and the
// account items live in the top bar's gear menu, not the sidebar. Brokerage is
// gone (Mahmoud, 9 Dec). Soon tags follow the signed-off sidebar. Income fund
// is live with no tag (the app-wide Beta badge covers it, Mahmoud 14 Dec). Zakat carries its own Beta
// (Figma, DESIGN.md feature labels): the calculator is live, its rules await a
// scholar's review.
export type NavItem = {
  key: string; label: string; icon: LucideIcon; to?: string;
  /** Search params for the link. */
  search?: Record<string, string>;
  /** Paths that mark this item active. `exact` entries match only themselves. */
  match: { exact?: string[]; prefix?: string[] };
  tag?: "soon" | "beta";
  level?: Level;
};

export const SIDEBAR: NavItem[][] = [
  [
    { key: "home", label: "Home", icon: House, to: "/app", match: { exact: ["/app"] } },
    { key: "spending", label: "Spending", icon: Wallet, to: "/app/spending", match: { prefix: ["/app/spending", "/app/transactions"] } },
    { key: "investments", label: "Investments", icon: ChartPie, level: "full", to: "/app/invest", match: { prefix: ["/app/invest"] } },
    { key: "credit-score", label: "Credit score", icon: Gauge, level: "full", to: "/app/credit-score", match: { prefix: ["/app/credit-score"] }, tag: "soon" },
    { key: "equity", label: "Equity", icon: ChartColumn, level: "full", to: "/app/equity", match: { prefix: ["/app/equity"] } },
    { key: "forecast", label: "Forecast", icon: Binoculars, level: "full", to: "/app/forecast",
      match: { prefix: ["/app/forecast", "/app/retirement", "/app/planning", "/app/net-worth-flow"] } },
    { key: "goals", label: "Goals", icon: Target, to: "/app/goals", match: { prefix: ["/app/goals"] } },
    { key: "financial-health", label: "Financial health", icon: HeartPulse, to: "/app/financial-health", match: { prefix: ["/app/financial-health", "/app/action-plan"] } },
    { key: "ai", label: "HelloMaal AI", icon: Sparkles, to: "/app/advisor", match: { prefix: ["/app/advisor"] } },
  ],
  [
    { key: "income-fund", label: "Income fund", icon: Sprout, level: "full", to: "/app/services/income-fund", match: { prefix: ["/app/services/income-fund"] } },
    { key: "estate", label: "Estate planning", icon: ScrollText, level: "full", to: "/app/services/estate-planning", match: { prefix: ["/app/services/estate-planning"] }, tag: "beta" },
    { key: "tax", label: "Tax", icon: Receipt, level: "full", to: "/app/services/tax", match: { prefix: ["/app/services/tax"] }, tag: "soon" },
    { key: "planner", label: "Planner sessions", icon: NotebookPen, level: "full", to: "/app/services/financial-planner", match: { prefix: ["/app/services/financial-planner", "/app/services/cfp-sessions"] }, tag: "soon" },
    { key: "zakat", label: "Zakat", icon: HandCoins, level: "full", to: "/app/services/zakat", match: { prefix: ["/app/services/zakat"] }, tag: "beta" },
    { key: "vault", label: "Vault", icon: Archive, to: "/app/vault", match: { prefix: ["/app/vault"] } },
  ],
];

/** True when `path` belongs to this nav item. */
export function itemActive(item: NavItem, path: string) {
  const p = path.replace(/\/+$/, "") || "/";
  if (item.match.exact?.includes(p)) return true;
  return (item.match.prefix ?? []).some((pre) => p === pre || p.startsWith(pre + "/"));
}

const byKey = (k: string) => SIDEBAR.flat().find((i) => i.key === k)!;

const inFull = (i: NavItem) => i.level === "full";
/** Simple view's sidebar: one short group, then everything else under a More row. */
export const SIMPLE_NAV = { shown: SIDEBAR.flat().filter((i) => !inFull(i)), more: SIDEBAR.flat().filter(inFull) };

/** Mobile bottom tab bar (Figma 93:238): four destinations, then More. */
export const MOBILE_TABS: { key: string; label: string; icon: LucideIcon; to: string; area?: string; prefix?: string }[] = [
  { key: "home", label: "Home", icon: House, to: "/app", area: "home" },
  { key: "spending", label: "Spending", icon: Wallet, to: "/app/spending", area: "spending" },
  { key: "invest", label: "Invest", icon: ChartPie, to: "/app/invest", area: "invest" },
  { key: "ai", label: "HelloMaal AI", icon: Sparkles, to: "/app/advisor", prefix: "/app/advisor" },
];

/** The More sheet (Figma 102:920): every area the tab bar does not show. */
export const MORE_GROUPS: { label: string; items: NavItem[] }[] = [
  { label: "Track", items: ["credit-score", "equity", "forecast", "goals", "financial-health"].map(byKey) },
  { label: "Services", items: ["income-fund", "estate", "tax", "planner", "zakat", "vault"].map(byKey) },
];

/** The same sheet in Simple view: what stays, then the rest behind its More row. */
const sheetItems = MORE_GROUPS.flatMap((g) => g.items);
export const SIMPLE_MORE = { shown: sheetItems.filter((i) => !inFull(i)), more: sheetItems.filter(inFull) };

const matches = (path: string, to: string) =>
  to === "/app" ? path === "/app" || path === "/app/" : path === to || path.startsWith(to + "/");

/** The Track area a path belongs to (null outside Track). */
export function areaFor(path: string): Area | null {
  for (const a of TRACK) {
    if (a.key === "home") { if (matches(path, "/app")) return a; continue; }
    if (matches(path, a.to) || a.pages.some((p) => matches(path, p.to))) return a;
  }
  return null;
}

export const isActivePath = matches;

/** The tab a path is on. The most specific match wins (/app/invest or /app/invest/…); hash tabs are never the current one. */
export function activePage(area: Area, path: string): SubPage | undefined {
  return [...area.pages].filter((p) => !p.hash).sort((a, b) => b.to.length - a.to.length)
    .find((p) => matches(path, p.to) || (p.activeFor ?? []).some((pre) => matches(path, pre)));
}

/** True when the phone tab bar goes to this area, so on a phone it was never under More. */
export function onTabBar(path: string): boolean {
  const area = areaFor(path);
  return !!area && activePage(area, path)?.level !== "full" && MOBILE_TABS.some((t) => t.area === area.key);
}

/** True for pages Simple view lists under More. */
export function isFullOnly(path: string): boolean {
  const area = areaFor(path);
  return SIDEBAR.flat().some((i) => inFull(i) && itemActive(i, path)) || (!!area && activePage(area, path)?.level === "full");
}

// Pages that are not in the sidebar but still need a top-bar title.
const EXTRA_TITLES: { prefix: string; title: string }[] = [
  { prefix: "/app/settings", title: "Settings" },
  { prefix: "/app/accounts", title: "Accounts" },
  { prefix: "/app/services/zakat/past-years", title: "Zakat" },
  { prefix: "/app/services/estate-planning", title: "Estate planning" },
  { prefix: "/app/services/cfp-sessions", title: "Financial planning sessions" },
  { prefix: "/app/services/financial-planner", title: "Financial planning sessions" },
  { prefix: "/app/zakat", title: "Zakat" },
  { prefix: "/app/market-brief", title: "Market brief" },
  { prefix: "/app/recap", title: "Weekly recap" },
  { prefix: "/app/marketplace", title: "Marketplace" },
];

/**
 * The desktop top bar's page title (Figma App / Top bar 93:207): every app
 * page shows one, top left in Lora. Areas with section tabs use the area name;
 * other pages use their sidebar label. Home draws its own greeting instead.
 */
export function pageTitleFor(path: string): string | null {
  const p = path.replace(/\/+$/, "") || "/";
  if (p === "/app") return null;
  const area = areaFor(p);
  if (area && area.pages.length > 1) return area.label;
  for (const x of EXTRA_TITLES) if (p === x.prefix || p.startsWith(x.prefix + "/")) return x.title;
  for (const item of SIDEBAR.flat()) if (itemActive(item, p)) return item.label;
  if (area) return area.label;
  return null;
}

// A page can name itself in the desktop top bar (Accounts › account detail
// shows the account's name, Figma 152:888). Cleared when the page unmounts.
let titleOverride: { path: string; title: string } | null = null;
const titleListeners = new Set<() => void>();
export function setPageTitleOverride(path: string, title: string | null) {
  titleOverride = title ? { path, title } : (titleOverride?.path === path ? null : titleOverride);
  titleListeners.forEach((l) => l());
}
export function subscribePageTitle(l: () => void) {
  titleListeners.add(l);
  return () => { titleListeners.delete(l); };
}
export function pageTitleOverrideFor(path: string): string | null {
  return titleOverride && titleOverride.path === path ? titleOverride.title : null;
}

/** Settings pages, shown as tabs in the floating header. */
export const SETTINGS_TABS = [
  { to: "/app/settings/profile", label: "Profile" },
  { to: "/app/settings/family", label: "Family" },
  { to: "/app/settings/refer", label: "Refer friends" },
  { to: "/app/settings/security", label: "Privacy & Security" },
  { to: "/app/settings/membership", label: "Membership" },
] as const;

/** The browser tab's title: the page's own name first, so several open tabs can be told apart. */
export function documentTitleFor(path: string, override: string | null): string {
  const p = path.replace(/\/+$/, "") || "/";
  const name = override
    ?? (p === "/app" ? "Home" : null)
    ?? SETTINGS_TABS.find((t) => t.to === p)?.label
    ?? TRACK.flatMap((a) => a.pages.filter((s) => s.label !== "Overview")).find((s) => matches(p, s.to))?.label
    ?? pageTitleFor(p);
  return name ? `${name} | HelloMaal` : "HelloMaal";
}
