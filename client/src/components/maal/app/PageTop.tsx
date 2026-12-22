import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { useMembership } from "@/components/maal/checkout/useMembership";
import { isActivePath, pageTitleFor, pageTitleOverrideFor, subscribePageTitle } from "@/components/maal/nav/sections";
import { useSectionTabs } from "@/components/maal/nav/SectionTabs";
import { GlassBar } from "./GlassBar";
import { TopBarActions } from "./TopBar";

/**
 * Two glass capsules that stay as the page scrolls under them: the section's
 * tabs on the left, the shell actions on the right. Phones show the tabs only
 * (the actions are in the mobile top bar) and let them scroll away.
 */
export function HeaderDock({ tabs, showAi }: { tabs?: ReactNode; showAi?: boolean }) {
  return (
    <div className="as-dock">
      {tabs ? <GlassBar className="as-dock-tabs">{tabs}</GlassBar> : <span />}
      <GlassBar className="as-dock-actions"><TopBarActions showAi={showAi} /></GlassBar>
    </div>
  );
}

/** Top of every page but Home: the title scrolls away, the capsules stay. */
export function PageTop() {
  const { pathname } = useLocation();
  const override = useSyncExternalStore(subscribePageTitle, () => pageTitleOverrideFor(pathname), () => null);
  const title = override ?? pageTitleFor(pathname);
  const sectionTabs = useSectionTabs();
  // Behind the paywall the section can't be used, so its tabs go too. Settings stays open.
  const usage = useMembership();
  const tabs = usage?.paywalled && !isActivePath(pathname, "/app/settings") ? null : sectionTabs;
  return (
    <div className="as-top" data-tabs={!!tabs}>
      {title && <p className="as-title">{title}</p>}
      <HeaderDock tabs={tabs} />
    </div>
  );
}
