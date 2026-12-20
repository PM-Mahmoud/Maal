import { AiHost } from "@/components/maal/ai/Host";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { TrainingConsentProvider } from "@/components/maal/app/TrainingConsentProvider";
import { TrainingNotice } from "@/components/maal/app/TrainingNotice";
import { initPrivacy } from "@/components/maal/home/prefs";
import "@/components/maal/home/home.css";
import "./shell.css";
import { SectionTabs } from "@/components/maal/nav/SectionTabs";
import { Sidebar } from "./Sidebar";
import { DesktopTopBar, MobileTabBar, MobileTopBar } from "./TopBar";
import { AddAccountHost } from "@/components/maal/accounts/AddAccountDialog";
import { OPEN_FEEDBACK_EVENT, OPEN_SUPPORT_EVENT } from "./SettingsMenu";
import { ShellPanels } from "./ShellPanels";
import { MembershipGate } from "@/components/maal/checkout/MembershipPrompts";
export { BetaBadge } from "./BetaBadge";
export { OPEN_SUPPORT_EVENT, OPEN_FEEDBACK_EVENT };
export { SUPPORT_EMAIL } from "./ShellPanels";

/**
 * Signed-in app shell, Stage 3 (Figma page 18 "App shell", signed off 6 Dec):
 * desktop sidebar with the Ask HelloMaal bar, top bar (area title, privacy
 * eye, refer friends, avatar, add account, HelloMaal AI, settings menu),
 * section tabs, page, disclaimer footer; on phones a mobile top bar and the
 * floating bottom tab bar with its More sheet. Home draws its own greeting
 * row with the same actions (TopBarActions), so the desktop top bar is hidden
 * there. Account items moved from the sidebar into the settings menu.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  // Full-screen pages without the shell (Personalise your answers, Figma 380:6494).
  const bare = location.pathname === "/app/advisor/personalise";
  const isHome = location.pathname === "/app" || location.pathname === "/app/";

  useEffect(() => { initPrivacy(); }, []);

  if (bare) {
    return (
      <div className="mh-shell min-h-screen">
        <TrainingConsentProvider>{children}</TrainingConsentProvider>
        <AiHost />
      </div>
    );
  }

  return (
    <div className="mh-shell min-h-screen flex">
      <Sidebar showAsk />
      <div className="as-shell-body flex-1 min-w-0 flex flex-col">
        {!isHome && <DesktopTopBar showAi />}
        <MobileTopBar />
        <main className="mh-main flex-1 min-w-0">
          {/* Paywall once the trial ends unpaid (Figma 505:4288); Settings stays open. */}
          <MembershipGate><SectionTabs /><TrainingConsentProvider><TrainingNotice />{children}</TrainingConsentProvider></MembershipGate>
        </main>
        <AiHost />
        <footer className="mh-app-footer mh-gutter-x border-t border-[var(--mh-line)] py-4">
          <Disclaimer variant="inline" />
          {/* HEL-320: attribution the Logo.dev free plan asks for (logos are served via /api/v1/logos). */}
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground tracking-wide">
            <a href="https://www.logo.dev" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--mh-ink)]">Logos provided by Logo.dev</a>
          </p>
        </footer>
      </div>
      <MobileTabBar />
      <AddAccountHost />
      <ShellPanels />
    </div>
  );
}
