import { Children, useEffect, useRef, type ReactNode } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { useView } from "@/components/maal/home/prefs";
import { SETTINGS_TABS, activePage, areaFor, isActivePath, type SubPage } from "./sections";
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
  }, [activeKey, Children.count(children)]); // eslint-disable-line react-hooks/exhaustive-deps -- Simple and Full have different tabs
  return <nav ref={ref} className="mn-tabs" aria-label={label}>{children}</nav>;
}

/** Tabs for Settings, or for the pages inside the current Track area (Spending, Invest, Forecast). Null when there is one page. */
export function useSectionTabs(): ReactNode {
  const { pathname } = useLocation();
  const simple = useView() === "simple";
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
  // The links match exactly, or the router would also mark Overview as current on every sub-page.
  const active = activePage(area, pathname);
  const hidden = simple ? area.pages.filter((p) => p.level === "full") : [];
  const shown = area.pages.filter((p) => !hidden.includes(p));
  return (
    <TabRow label={`${area.label} pages`} activeKey={active?.to ?? ""}>
      {shown.map((p) => (
        <Link key={p.to + (p.hash ?? "")} to={p.to} hash={p.hash} activeOptions={{ exact: true }} className="mn-tab" data-active={active === p}
          aria-current={active === p ? "page" : undefined}>
          {p.label}
        </Link>
      ))}
      {hidden.length > 0 && <MoreTab pages={hidden} active={active} />}
    </TabRow>
  );
}

/** Simple view: the area's other pages, one tap away. Names the page you are on when it is one of them. */
function MoreTab({ pages, active }: { pages: SubPage[]; active?: SubPage }) {
  const here = pages.find((p) => p === active);
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="mn-tab mn-tab--more" data-active={!!here} aria-current={here ? "page" : undefined}
        aria-label={here ? `${here.label}, more pages` : "More pages"}>
        {here?.label ?? "More"}<ChevronDown aria-hidden />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh mh-menu" align="end" sideOffset={8} collisionPadding={16}>
          {pages.map((p) => (
            <DropdownMenu.Item key={p.to} className="mh-menu-item" asChild>
              <Link to={p.to} activeOptions={{ exact: true }} aria-current={p === here ? "page" : undefined}>{p.label}</Link>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
