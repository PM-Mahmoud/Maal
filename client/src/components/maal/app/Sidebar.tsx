import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, PanelLeft, Sparkles } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { MaalMark } from "@/components/maal/MaalMark";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { SIDEBAR, itemActive, type NavItem } from "@/components/maal/nav/sections";
import { BetaBadge } from "./BetaBadge";
import { GlassBar } from "./GlassBar";

const COLLAPSE_KEY = "maal.sidebar.collapsed";
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
}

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

/** Desktop sidebar (Figma App / Sidebar 93:31): four groups split by dividers. */
export function Sidebar({ showAsk }: { showAsk: boolean }) {
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const nav = useRef<HTMLElement>(null);
  // The Ask bar floats over the end of the list, so bring the current page's row clear of it.
  useEffect(() => {
    const list = nav.current;
    const row = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !row) return;
    const over = row.getBoundingClientRect().bottom - (list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom));
    if (over > 0) list.scrollTop += over;
  }, [pathname]);
  function toggle() {
    setCollapsed((c) => {
      try { localStorage.setItem(COLLAPSE_KEY, c ? "0" : "1"); } catch { /* storage unavailable */ }
      return !c;
    });
  }
  return (
    <aside className="as-side hidden md:flex shrink-0 flex-col sticky top-0 h-screen" data-collapsed={collapsed}>
      <div className="as-brand">
        <Link to="/app" activeOptions={{ exact: true }} aria-label="HelloMaal home">
          {collapsed ? <MaalMark size={28} /> : <MaalLogo height={26} />}
        </Link>
        {!collapsed && <BetaBadge />}
        <button
          type="button"
          className="as-collapse"
          onClick={toggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          <PanelLeft aria-hidden />
        </button>
      </div>
      <nav ref={nav} aria-label="Main navigation" className="as-nav">
        {SIDEBAR.map((group, i) => (
          <div key={i}>
            {i > 0 && <hr className="as-divider" />}
            <div className="as-group">
              {group.map((item) => <NavRow key={item.key} item={item} path={pathname} />)}
            </div>
          </div>
        ))}
      </nav>
      {showAsk && (
        <div className="as-ask-foot">
          {collapsed ? (
            <button type="button" className="as-ask-icon" onClick={() => openAdvisorPopup()} aria-label="Ask HelloMaal" title="Ask HelloMaal">
              <Sparkles aria-hidden />
            </button>
          ) : <AskBar />}
        </div>
      )}
    </aside>
  );
}
