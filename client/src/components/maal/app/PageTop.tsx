import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { usePaywallLock } from "@/components/maal/checkout/useMembership";
import { pageTitleFor, pageTitleOverrideFor, subscribePageTitle } from "@/components/maal/nav/sections";
import { useSectionTabs } from "@/components/maal/nav/SectionTabs";
import { GlassBar } from "./GlassBar";
import { setFolded, useFolded, useHasPanel, type Side } from "./sides";
import { TopBarActions } from "./TopBar";

/** The round button that folds one side of the frame. Its icon shows that side filled while it is open. */
function FoldButton({ side }: { side: Side }) {
  const folded = useFolded(side);
  const name = side === "left" ? "sidebar" : "side panel";
  const label = folded ? `Open ${name}` : `Fold ${name}`;
  return (
    <GlassBar className={`as-fold as-fold--${side}`}>
      <button type="button" className="as-btn" onClick={() => setFolded(side, !folded)} aria-expanded={!folded}
        aria-controls={side === "left" ? "app-sidebar" : "page-panel"} aria-label={label} title={label}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
          <rect x="3.5" y="4.5" width="17" height="15" rx="4" />
          {side === "left"
            ? <rect x="6.25" y="7.25" width={folded ? 1.5 : 4.5} height="9.5" rx={folded ? 0.75 : 1.5} fill="currentColor" stroke="none" />
            : <rect x={folded ? 16.25 : 13.25} y="7.25" width={folded ? 1.5 : 4.5} height="9.5" rx={folded ? 0.75 : 1.5} fill="currentColor" stroke="none" />}
        </svg>
      </button>
    </GlassBar>
  );
}

/**
 * Glass capsules that stay as the page scrolls under them: the section's tabs
 * on the left, the shell actions on the right, and a round button at each end
 * that folds that side. Phones show the tabs only (the actions are in the
 * mobile top bar) and let them scroll away.
 */
export function HeaderDock({ tabs, showAi }: { tabs?: ReactNode; showAi?: boolean }) {
  const hasPanel = useHasPanel();
  return (
    <div className="as-dock">
      <div className="as-dock-left">
        <FoldButton side="left" />
        {tabs && <GlassBar className="as-dock-tabs">{tabs}</GlassBar>}
      </div>
      <div className="as-dock-right">
        <GlassBar className="as-dock-actions"><TopBarActions showAi={showAi} /></GlassBar>
        {hasPanel && <FoldButton side="right" />}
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
