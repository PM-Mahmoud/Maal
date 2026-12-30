import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronDown, Ellipsis, Sparkles } from "lucide-react";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { MaalMark } from "@/components/maal/MaalMark";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { useView } from "@/components/maal/home/prefs";
import { SIDEBAR, SIMPLE_NAV, itemActive, type NavItem } from "@/components/maal/nav/sections";
import { BetaBadge } from "./BetaBadge";
import { GlassBar } from "./GlassBar";
import { FoldButton } from "./FoldButton";
import { useFolded } from "./sides";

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

/** Simple view's list: six areas, then a More row with the rest under it. Open by itself while you are on one of them. */
function SimpleNav({ path }: { path: string }) {
  const inMore = SIMPLE_NAV.more.some((i) => itemActive(i, path));
  const [open, setOpen] = useState(inMore);
  // Opened while drawing, so the list can scroll to the current row straight after.
  const [was, setWas] = useState(inMore);
  if (was !== inMore) { setWas(inMore); if (inMore) setOpen(true); }
  return (
    <>
      <div className="as-group">
        {SIMPLE_NAV.shown.map((item) => <NavRow key={item.key} item={item} path={path} />)}
        <button type="button" className="as-item as-item--more" aria-expanded={open} aria-controls="as-more-nav" title="More" onClick={() => setOpen((o) => !o)}>
          <Ellipsis aria-hidden /><span className="as-item-label">More</span><ChevronDown className="as-chev" aria-hidden />
        </button>
      </div>
      <div id="as-more-nav" className="as-group" hidden={!open}>
        {SIMPLE_NAV.more.map((item) => <NavRow key={item.key} item={item} path={path} />)}
      </div>
    </>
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
  const simple = useView() === "simple";
  const collapsed = useFolded("left");
  const [peek, setPeek] = useState(false);
  const open = !collapsed || peek;
  // Pressing the fold button folds it straight away, though the pointer is still on it.
  useEffect(() => { if (collapsed) setPeek(false); }, [collapsed]);
  const nav = useRef<HTMLElement>(null);
  // The Ask bar floats over the end of the list, so bring the current page's row clear of it.
  useEffect(() => {
    const list = nav.current;
    const row = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !row) return;
    const over = row.getBoundingClientRect().bottom - (list.getBoundingClientRect().bottom - parseFloat(getComputedStyle(list).paddingBottom));
    if (over > 0) list.scrollTop += over;
  }, [pathname, simple]);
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
          <FoldButton side="left" />
        </div>
        <nav ref={nav} aria-label="Main navigation" className="as-nav">
          {simple ? <SimpleNav path={pathname} /> : SIDEBAR.map((group, i) => (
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
