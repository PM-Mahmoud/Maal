import { useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { SETTINGS_TABS, areaFor, isActivePath } from "./sections";
import "./nav.css";

/** The row of tabs inside the header capsule. Scrolls sideways when it is wider than the screen. */
export function TabRow({ label, activeKey, children }: { label: string; activeKey: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  // Keep the current tab in view on phones, without moving the page itself.
  useEffect(() => {
    const row = ref.current;
    const tab = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !tab) return;
    row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [activeKey]);
  return <nav ref={ref} className="mn-tabs" aria-label={label}>{children}</nav>;
}

/** Tabs for Settings, or for the pages inside the current Track area (Spending, Invest, Forecast). Null when there is one page. */
export function useSectionTabs(): ReactNode {
  const { pathname } = useLocation();
  if (isActivePath(pathname, "/app/settings")) {
    const path = pathname.replace(/\/+$/, "");
    return (
      <TabRow label="Settings sections" activeKey={path}>
        {SETTINGS_TABS.map((t) => (
          <Link key={t.to} to={t.to} activeOptions={{ exact: true }} className="mn-tab" data-active={path === t.to} aria-current={path === t.to ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </TabRow>
    );
  }
  const area = areaFor(pathname);
  if (!area || area.pages.length < 2) return null;
  // Most specific match wins (e.g. /app/invest vs /app/invest/…).
  // The links match exactly, or the router would also mark Overview as current on every sub-page.
  // Hash tabs (sections of another tab's page) are never the active tab.
  const active = [...area.pages].filter((p) => !p.hash)
    .sort((a, b) => b.to.length - a.to.length).find((p) => isActivePath(pathname, p.to) || (p.activeFor ?? []).some((pre) => isActivePath(pathname, pre)));
  return (
    <TabRow label={`${area.label} pages`} activeKey={active?.to ?? ""}>
      {area.pages.map((p) => (
        <Link key={p.to + (p.hash ?? "")} to={p.to} hash={p.hash} activeOptions={{ exact: true }} className="mn-tab" data-active={active === p}
          aria-current={active === p ? "page" : undefined}>
          {p.label}
        </Link>
      ))}
    </TabRow>
  );
}
