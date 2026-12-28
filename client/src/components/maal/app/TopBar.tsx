import { Link, useLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Ellipsis, Gift, Plus, Sparkles } from "lucide-react";
import { supabase } from "@/integrations/api";
import { MaalLogo } from "@/components/maal/MaalLogo";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { MOBILE_TABS, MORE_GROUPS, areaFor, isActivePath, itemActive } from "@/components/maal/nav/sections";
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

/** The round green HelloMaal AI button, on its own beside a bar. */
function AiButton() {
  return (
    <button type="button" className="as-ai" onClick={() => openAdvisorPopup()} aria-label="Open HelloMaal AI" title="HelloMaal AI">
      <Sparkles aria-hidden />
    </button>
  );
}

/**
 * Actions at the right of the floating header: a capsule for the quiet ones
 * (privacy eye, refer friends, settings, avatar), then Add account and
 * HelloMaal AI as round buttons of their own.
 */
export function TopBarActions({ showAi = true }: { showAi?: boolean }) {
  return (
    <>
      <GlassBar className="as-dock-actions">
        <PrivacyToggle />
        <Link to="/app/settings/refer" className="as-btn" aria-label="Refer friends" title="Refer friends">
          <Gift aria-hidden />
        </Link>
        <SettingsMenu variant="popover" />
        <Avatar />
      </GlassBar>
      <GlassBar className="as-round">
        <Link to={CONNECT_PATH} className="as-btn" aria-label="Add account" title="Add account">
          <Plus aria-hidden />
        </Link>
      </GlassBar>
      {showAi && <AiButton />}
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

const AI_PATH = "/app/advisor";

/** Mobile bottom tab bar (Figma 93:238) with HelloMaal AI beside it, and its More sheet (102:920). */
export function MobileTabBar() {
  const { pathname } = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const areaKey = areaFor(pathname)?.key;
  const tabActive = (t: (typeof MOBILE_TABS)[number]) =>
    t.prefix ? isActivePath(pathname, t.prefix) : areaKey === t.area;
  const onAi = isActivePath(pathname, AI_PATH);
  const onMain = onAi || MOBILE_TABS.some(tabActive);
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
        <Link to={AI_PATH} className="as-ai" data-active={onAi} aria-current={onAi ? "page" : undefined} aria-label="HelloMaal AI">
          <Sparkles aria-hidden />
        </Link>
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
                  <Link key={item.key} to={item.to} activeOptions={{ exact: true }} className="as-tile" data-active={active}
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
