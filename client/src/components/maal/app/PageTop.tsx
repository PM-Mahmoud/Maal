import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { TrialChip } from "@/components/maal/checkout/MembershipPrompts";
import { usePaywallLock } from "@/components/maal/checkout/useMembership";
import { pageTitleFor, pageTitleOverrideFor, subscribePageTitle } from "@/components/maal/nav/sections";
import { useSectionTabs } from "@/components/maal/nav/SectionTabs";
import { DockFigure } from "./DockFigure";
import { GlassBar } from "./GlassBar";
import { TopBarActions } from "./TopBar";

/**
 * Glass capsules that stay as the page scrolls under them: the section's tabs
 * on the left, the page's main figure once it has scrolled away (DockFigure)
 * and the shell actions on the right. Phones show the tabs only (the
 * actions are in the mobile top bar) and let them scroll away.
 */
export function HeaderDock({ tabs }: { tabs?: ReactNode }) {
  return (
    <div className="as-dock">
      <div className="as-dock-left">
        {tabs && <GlassBar className="as-dock-tabs">{tabs}</GlassBar>}
      </div>
      <div className="as-dock-right">
        <TrialChip />
        <DockFigure />
        <GlassBar className="as-dock-actions"><TopBarActions /></GlassBar>
      </div>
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
  const tabs = usePaywallLock() ? null : sectionTabs;
  return (
    <div className="as-top" data-tabs={!!tabs}>
      {title && <p className="as-title">{title}</p>}
      <HeaderDock tabs={tabs} />
    </div>
  );
}
