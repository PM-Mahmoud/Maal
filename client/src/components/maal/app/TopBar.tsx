import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Ellipsis, Gift, Plus, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/api";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { openAdvisorPopup } from "@/components/maal/advisor/AdvisorPopup";
import { MOBILE_TABS, MORE_GROUPS, areaFor, isActivePath, itemActive, pageTitleFor, pageTitleOverrideFor, subscribePageTitle } from "@/components/maal/nav/sections";
import { BetaBadge } from "./BetaBadge";
import { PrivacyToggle } from "./PrivacyToggle";
import { SettingsMenu, Sheet } from "./SettingsMenu";
import { PROFILE_UPDATED_EVENT } from "@/components/maal/settings/api";

/** Bank connections land on the Accounts "connect" page (manual flow while no provider is live). */
export const CONNECT_PATH = "/app/accounts/connect";

/** The top bar turns glass once content scrolls under it (DESIGN.md section 6). */
export function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return scrolled;
}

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

/** "Your colour" from Settings → Profile, shown as a ring on the avatar. */
function useProfileColour() {
  const [colour, setColour] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/v1/profile", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => { if (live) setColour(p?.profile_colour ?? null); })
      .catch(() => {});
    void load();
    window.addEventListener(PROFILE_UPDATED_EVENT, load);
    return () => { live = false; window.removeEventListener(PROFILE_UPDATED_EVENT, load); };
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
 * Right-hand actions of the desktop top bar (Figma App / Top bar 93:207):
 * privacy eye, refer friends, avatar, add account, HelloMaal AI, settings.
 * Home renders the same cluster beside its greeting.
 */
export function TopBarActions({ showAi = true }: { showAi?: boolean }) {
  return (
    <div className="as-actions">
      <PrivacyToggle />
      <Link to="/app/settings/refer" className="as-btn as-btn--accent" aria-label="Refer friends" title="Refer friends">
        <Gift aria-hidden />
      </Link>
      <Avatar />
      <Link to={CONNECT_PATH} className="as-btn" aria-label="Add account" title="Add account">
        <Plus aria-hidden />
      </Link>
      {showAi && (
        <button type="button" className="as-btn as-btn--accent" onClick={() => openAdvisorPopup()} aria-label="Open HelloMaal AI" title="HelloMaal AI">
          <Sparkles aria-hidden />
        </button>
      )}
      <SettingsMenu variant="popover" />
    </div>
  );
}

/** Desktop top bar: the page title on the left (every page), actions on the right. */
export function DesktopTopBar({ showAi }: { showAi: boolean }) {
  const { pathname } = useLocation();
  const scrolled = useScrolled();
  const override = useSyncExternalStore(subscribePageTitle, () => pageTitleOverrideFor(pathname), () => null);
  const title = override ?? pageTitleFor(pathname);
  return (
    <header className="as-topbar" data-scrolled={scrolled}>
      {title && <p className="as-title">{title}</p>}
      <TopBarActions showAi={showAi} />
    </header>
  );
}

/** Mobile top bar (Figma 93:269): logo + Beta, then privacy eye, settings, avatar. */
export function MobileTopBar() {
  const scrolled = useScrolled();
  return (
    <header className="as-mtop" data-scrolled={scrolled}>
      <div className="flex items-center gap-2 min-w-0">
        <Link to="/app" aria-label="HelloMaal home"><MaalLogo height={24} /></Link>
        <BetaBadge />
      </div>
      <div className="flex items-center gap-2">
        <PrivacyToggle />
        <SettingsMenu variant="sheet" />
        <Avatar />
      </div>
    </header>
  );
}

/** Mobile bottom tab bar (Figma 93:238) and its More sheet (102:920). */
export function MobileTabBar() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const areaKey = areaFor(pathname)?.key;
  const tabActive = (t: (typeof MOBILE_TABS)[number]) =>
    t.prefix ? isActivePath(pathname, t.prefix) : areaKey === t.area;
  const onMain = MOBILE_TABS.some(tabActive);
  return (
    <>
      <nav className="as-tabbar" aria-label="Main navigation">
        {MOBILE_TABS.map((t) => {
          const active = !moreOpen && tabActive(t);
          return (
            <Link key={t.key} to={t.to} className="as-tab" data-active={active} aria-current={active ? "page" : undefined}>
              <t.icon aria-hidden /><span>{t.label}</span>
            </Link>
          );
        })}
        <button type="button" className="as-tab" data-active={moreOpen || !onMain} aria-haspopup="dialog"
          aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
          <Ellipsis aria-hidden /><span>More</span>
        </button>
      </nav>
      <Sheet open={moreOpen} onOpenChange={setMoreOpen} title="More">
        {MORE_GROUPS.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <h3 className="as-more-label">{g.label}</h3>
            <div className="as-tiles">
              {g.items.map((item) => {
                const tag = item.tag && <span className="as-tag" data-tag={item.tag}>{item.tag === "soon" ? "Soon" : "Beta"}</span>;
                const body = (
                  <>
                    <span className="as-tile-top"><item.icon aria-hidden />{tag}</span>
                    <span>{item.label}</span>
                  </>
                );
                if (!item.to) return <div key={item.key} className="as-tile" aria-disabled="true">{body}</div>;
                const active = itemActive(item, pathname);
                return (
                  <Link key={item.key} to={item.to} className="as-tile" data-active={active}
                    aria-current={active ? "page" : undefined} onClick={() => setMoreOpen(false)}>
                    {body}
                  </Link>
                );
              })}
            </div>
          </section>
        ))}
      </Sheet>
    </>
  );
}
