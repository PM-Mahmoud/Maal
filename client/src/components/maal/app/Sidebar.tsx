import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, PanelLeft, Sparkles } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { MaalMark } from "@/components/maal/MaalMark";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { SIDEBAR, itemActive, type NavItem } from "@/components/maal/nav/sections";
import { BetaBadge } from "./BetaBadge";
import { GlassBar } from "./GlassBar";
import { setFolded, useFolded } from "./sides";

/** One sidebar row: a link, or a plain row for a Soon item that has no page yet. */
export function NavRow({ item, path, onNavigate }: { item: NavItem; path: string; onNavigate?: () => void }) {
  const Icon = item.icon;
  const active = itemActive(item, path);
  const tag = item.tag && (
    <span className="as-tag" data-tag={item.tag}>{item.tag === "soon" ? "Soon" : "Beta"}</span>
  );
  if (!item.to) {
    return (
      <div className="as-item" aria-disabled="true" title={`${item.label}: coming soon`}>
        <Icon aria-hidden /><span className="as-item-label">{item.label}</span>{tag}
      </div>
    );
  }
  return (
    <Link
      to={item.to}
      search={item.search as never}
      onClick={onNavigate}
      activeOptions={{ exact: true }}
      className="as-item"
      data-active={active}
      aria-current={active ? "page" : undefined}
      title={item.label}
    >
      <Icon aria-hidden /><span className="as-item-label">{item.label}</span>{tag}
    </Link>
  );
}

/** Ask HelloMaal bar (Figma 93:196): type a question, send opens HelloMaal AI with it. */
export function AskBar() {
  const [q, setQ] = useState("");
  return (
    <form
      role="search"
      aria-label="Ask HelloMaal"
      onSubmit={(e) => {
        e.preventDefault();
        const question = q.trim();
        openAdvisorPopup(question ? { question } : {});
        setQ("");
      }}
    >
      <GlassBar className="as-ask">
        <Sparkles aria-hidden />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask HelloMaal"
          aria-label="Ask HelloMaal a question"
          maxLength={500}
        />
        <button type="submit" className="as-ask-send" aria-label="Send to HelloMaal AI">
          <ArrowUp aria-hidden />
        </button>
      </GlassBar>
    </form>
  );
}

/**
 * Desktop sidebar: four groups split by space. Folded, it is a strip of icons;
 * pointing at it (or tabbing into it) opens it over the page until you leave.
 */
export function Sidebar({ showAsk }: { showAsk: boolean }) {
  const { pathname } = useLocation();
  const collapsed = useFolded("left");
  const [peek, setPeek] = useState(false);
  const open = !collapsed || peek;
  const nav = useRef<HTMLElement>(null);
  // The Ask bar floats over the end of the list, so bring the current page's row clear of it.
  useEffect(() => {
    const list = nav.current;
    const row = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !row) return;
    const over = row.getBoundingClientRect().bottom - (list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom));
    if (over > 0) list.scrollTop += over;
  }, [pathname]);
  return (
    <div className="as-side" data-collapsed={collapsed}>
      <aside className="as-side-in" id="app-sidebar" aria-label="Sidebar" data-strip={!open || undefined} data-peek={(collapsed && peek) || undefined}
        onPointerEnter={(e) => { if (e.pointerType === "mouse") setPeek(true); }}
        onPointerLeave={(e) => {
          // Someone typing in the Ask bar, or using the keyboard, keeps it open.
          const on = document.activeElement;
          if (on && e.currentTarget.contains(on) && (on.tagName === "INPUT" || on.matches(":focus-visible"))) return;
          setPeek(false);
        }}
        onFocus={(e) => { if ((e.target as HTMLElement).matches(":focus-visible")) setPeek(true); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPeek(false); }}
        onKeyDown={(e) => { if (e.key === "Escape") setPeek(false); }}>
        <div className="as-brand">
          <Link to="/app" activeOptions={{ exact: true }} aria-label="HelloMaal home">
            <span className="as-brand-mark"><MaalMark size={28} /></span>
            <span className="as-brand-full"><MaalLogo height={26} /><BetaBadge /></span>
          </Link>
          {collapsed && (
            <button type="button" className="as-keep" onClick={(e) => {
              e.currentTarget.parentElement?.querySelector("a")?.focus({ preventScroll: true });
              setFolded("left", false);
            }} aria-label="Keep sidebar open" title="Keep sidebar open">
              <PanelLeft aria-hidden />
            </button>
          )}
        </div>
        <nav ref={nav} aria-label="Main navigation" className="as-nav">
          {SIDEBAR.map((group, i) => (
            <div key={i} className="as-group">
              {group.map((item) => <NavRow key={item.key} item={item} path={pathname} />)}
            </div>
          ))}
        </nav>
        {showAsk && (
          <div className="as-ask-foot">
            <button type="button" className="as-ask-icon" onClick={() => openAdvisorPopup()} aria-label="Ask HelloMaal" title="Ask HelloMaal">
              <Sparkles aria-hidden />
            </button>
            <AskBar />
          </div>
        )}
      </aside>
    </div>
  );
}
