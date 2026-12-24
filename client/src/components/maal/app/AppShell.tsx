import { AiHost } from "@/components/maal/ai/Host";
import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { TrainingConsentProvider } from "@/components/maal/app/TrainingConsentProvider";
import { TrainingNotice } from "@/components/maal/app/TrainingNotice";
import { initPrivacy } from "@/components/maal/home/prefs";
import "@/components/maal/home/home.css";
import "./shell.css";
import { FooterNoteSlot } from "./FooterNote";
import { Sidebar } from "./Sidebar";
import { TabTitle } from "./TabTitle";
import { PageTop } from "./PageTop";
import { CONNECT_PATH, MobileTabBar, MobileTopBar } from "./TopBar";
import { AddAccountHost } from "@/components/maal/accounts/AddAccountDialog";
import { OPEN_FEEDBACK_EVENT, OPEN_SUPPORT_EVENT } from "./SettingsMenu";
import { ShellPanels } from "./ShellPanels";
import { MembershipGate } from "@/components/maal/checkout/MembershipPrompts";
import { useMembership, usePaywallLock } from "@/components/maal/checkout/useMembership";
export { BetaBadge } from "./BetaBadge";
export { OPEN_SUPPORT_EVENT, OPEN_FEEDBACK_EVENT };
export { SUPPORT_EMAIL } from "./ShellPanels";

/**
 * Signed-in app shell, Stage 3 (Figma page 18 "App shell", signed off 6 Dec):
 * desktop sidebar with the Ask HelloMaal bar, page title, floating header
 * (section tabs and actions, see PageTop), page, disclaimer footer; on phones a
 * mobile top bar and the floating bottom tab bar with its More sheet. Home
 * draws its own greeting above the same floating header, so PageTop is hidden
 * there. Account items moved from the sidebar into the settings menu.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const locked = usePaywallLock();
  // Locked in Settings too: MembershipGate answers requests for it with the offer.
  const aiLocked = !!useMembership()?.paywalled;
  // Full-screen pages without the shell (Personalise your answers, Figma 380:6494).
  // Locked, they get the shell and its paywall like any other page.
  const bare = !locked && location.pathname === "/app/advisor/personalise";
  // Add account opens over Home, which has its own header.
  const isHome = ["/app", CONNECT_PATH].includes(location.pathname.replace(/\/+$/, ""));

  useEffect(() => { initPrivacy(); }, []);

  if (bare) {
    return (
      <div className="mh-shell min-h-screen">
        <TabTitle />
        <TrainingConsentProvider>{children}</TrainingConsentProvider>
        <AiHost />
      </div>
    );
  }

  return (
    <div className="mh-shell min-h-screen flex">
      <TabTitle />
      <Sidebar showAsk />
      <div className="as-shell-body flex-1 min-w-0 flex flex-col">
        <MobileTopBar />
        {!isHome && <PageTop />}
        <main className="mh-main flex-1 min-w-0">
          {/* Paywall once the trial ends unpaid (Figma 505:4288); Settings stays open. */}
          <MembershipGate><TrainingConsentProvider><TrainingNotice />{children}</TrainingConsentProvider></MembershipGate>
        </main>
        {!aiLocked && <AiHost />}
        <footer className="mh-app-footer mh-gutter-x border-t border-[var(--mh-line)] py-4">
          <Disclaimer variant="inline"><FooterNoteSlot /></Disclaimer>
          {/* HEL-320: attribution the Logo.dev free plan asks for (logos are served via /api/v1/logos). */}
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground tracking-wide">
            <a href="https://www.logo.dev" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--mh-ink)]">Logos provided by Logo.dev</a>
          </p>
        </footer>
      </div>
      <MobileTabBar />
      {!locked && <AddAccountHost />}
      <ShellPanels />
    </div>
  );
}
