import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ChevronDown, Ellipsis, Gift, Plus } from "lucide-react";
import { supabase } from "@/integrations/api";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { useView } from "@/components/maal/home/prefs";
import { MOBILE_TABS, MORE_GROUPS, SIMPLE_MORE, areaFor, isActivePath, itemActive, type NavItem } from "@/components/maal/nav/sections";
import { TrialChip } from "@/components/maal/checkout/MembershipPrompts";
import { BetaBadge } from "./BetaBadge";
import { DockFigure } from "./DockFigure";
import { GlassBar } from "./GlassBar";
import { PrivacyToggle } from "./PrivacyToggle";
import { SettingsMenu, Sheet } from "./SettingsMenu";
import { PROFILE_UPDATED_EVENT } from "@/components/maal/settings/api";

/** Bank connections land on the Accounts "connect" page (manual flow while no provider is live). */
export const CONNECT_PATH = "/app/accounts/connect";

export function initialsFor(name: string) {
  const parts = name.replace(/@.*$/, "").replace(/[._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Me";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

function useInitials() {
  const [initials, setInitials] = useState("");
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const u = data.user;
      setInitials(u ? initialsFor(u.name || u.email || "") : "");
    });
  }, []);
  return initials || "Me";
}

// One read per page load: the header is drawn again on every page.
let savedColour: Promise<string | null> | null = null;
function loadColour(): Promise<string | null> {
  const read = fetch("/api/v1/profile", { credentials: "include" })
    .then((r) => { if (!r.ok) throw new Error("Profile request failed."); return r.json(); })
    .then((p) => p?.profile_colour ?? null);
  savedColour = read;
  // A failed read isn't kept, so the next page tries again.
  read.catch(() => { if (savedColour === read) savedColour = null; });
  return read;
}

/** "Your colour" from Settings → Profile, shown as a ring on the avatar. */
function useProfileColour() {
  const [colour, setColour] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const show = (read: Promise<string | null>) => { read.then((c) => { if (live) setColour(c); }).catch(() => {}); };
    const reload = () => show(loadColour());
    show(savedColour ?? loadColour());
    window.addEventListener(PROFILE_UPDATED_EVENT, reload);
    return () => { live = false; window.removeEventListener(PROFILE_UPDATED_EVENT, reload); };
  }, []);
  return colour;
}

function Avatar() {
  const initials = useInitials();
  const colour = useProfileColour();
  return (
    <Link to="/app/settings/profile" className="as-btn as-avatar" data-colour={colour ?? undefined}
      aria-label={`Your profile (${initials})`} title="Your profile">
      {initials}
    </Link>
  );
}

/**
 * Actions in the floating header capsule (Figma App / Top bar 93:207):
 * privacy eye, refer friends, add account, settings, avatar. HelloMaal AI is
 * the Ask bar in the sidebar, folded or open, so it is not repeated here.
 */
export function TopBarActions() {
  return (
    <>
      <PrivacyToggle />
      <Link to="/app/settings/refer" className="as-btn as-btn--refer" aria-label="Refer friends" title="Refer friends">
        <Gift aria-hidden />
      </Link>
      <Link to={CONNECT_PATH} className="as-btn" aria-label="Add account" title="Add account">
        <Plus aria-hidden />
      </Link>
      <SettingsMenu variant="popover" />
      <Avatar />
    </>
  );
}

/** Mobile top bar (Figma 93:269): logo + Beta on a fade, then privacy eye, settings and avatar on glass. */
export function MobileTopBar() {
  return (
    <header className="as-mtop">
      <div className="as-mtop-lead">
        <div className="flex items-center gap-2 min-w-0 as-mtop-logo">
          <Link to="/app" activeOptions={{ exact: true }} aria-label="HelloMaal home"><MaalLogo height={24} /></Link>
          <BetaBadge />
          <TrialChip />
        </div>
        <DockFigure />
      </div>
      <GlassBar className="as-dock-actions">
        <PrivacyToggle />
        <SettingsMenu variant="sheet" />
        <Avatar />
      </GlassBar>
    </header>
  );
}

function Tiles({ items, path, close }: { items: NavItem[]; path: string; close: () => void }) {
  return (
    <div className="as-tiles">
      {items.map((item) => {
        const tag = item.tag && <span className="as-tag" data-tag={item.tag}>{item.tag === "soon" ? "Soon" : "Beta"}</span>;
        const body = (
          <>
            <span className="as-tile-top"><item.icon aria-hidden />{tag}</span>
            <span>{item.label}</span>
          </>
        );
        if (!item.to) return <div key={item.key} className="as-tile" aria-disabled="true">{body}</div>;
        const active = itemActive(item, path);
        return (
          <Link key={item.key} to={item.to} activeOptions={{ exact: true }} className="as-tile" data-active={active}
            aria-current={active ? "page" : undefined} onClick={close}>
            {body}
          </Link>
        );
      })}
    </div>
  );
}

/** Simple view's More sheet: three areas, then the rest under its own row. */
function SimpleMore({ path, close }: { path: string; close: () => void }) {
  const [open, setOpen] = useState(() => SIMPLE_MORE.more.some((i) => itemActive(i, path)));
  return (
    <>
      <Tiles items={SIMPLE_MORE.shown} path={path} close={close} />
      <button type="button" className="as-item as-item--more as-item--sheet" aria-expanded={open} aria-controls="as-more-tiles" onClick={() => setOpen((o) => !o)}>
        <span className="as-item-label">{open ? "Show less" : "Show everything"}</span><ChevronDown className="as-chev" aria-hidden />
      </button>
      <div id="as-more-tiles" hidden={!open}><Tiles items={SIMPLE_MORE.more} path={path} close={close} /></div>
    </>
  );
}

/** Mobile bottom tab bar (Figma 93:238) and its More sheet (102:920). */
export function MobileTabBar() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const simple = useView() === "simple";
  const areaKey = areaFor(pathname)?.key;
  const tabActive = (t: (typeof MOBILE_TABS)[number]) =>
    t.prefix ? isActivePath(pathname, t.prefix) : areaKey === t.area;
  const onMain = MOBILE_TABS.some(tabActive);
  return (
    <>
      <nav className="as-tabbar" aria-label="Main navigation">
        <GlassBar className="as-tabbar-body">
          {MOBILE_TABS.map((t) => {
            const active = !moreOpen && tabActive(t);
            return (
              <Link key={t.key} to={t.to} activeOptions={{ exact: true }} className="as-tab" data-active={active} aria-current={active ? "page" : undefined}>
                <t.icon aria-hidden /><span>{t.label}</span>
              </Link>
            );
          })}
          <button type="button" className="as-tab" data-active={moreOpen || !onMain} aria-haspopup="dialog"
            aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
            <Ellipsis aria-hidden /><span>More</span>
          </button>
        </GlassBar>
      </nav>
      <Sheet open={moreOpen} onOpenChange={setMoreOpen} title="More">
        {simple ? <SimpleMore path={pathname} close={() => setMoreOpen(false)} /> : MORE_GROUPS.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <h3 className="as-more-label">{g.label}</h3>
            <Tiles items={g.items} path={pathname} close={() => setMoreOpen(false)} />
          </section>
        ))}
      </Sheet>
    </>
  );
}
