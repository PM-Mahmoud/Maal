import { AiHost } from "@/components/maal/ai/Host";
import { useLocation } from "@tanstack/react-router";
import { toast } from "sonner";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { TrainingConsentProvider } from "@/components/maal/app/TrainingConsentProvider";
import { firstTimeSimple, initPrivacy, setView, useView } from "@/components/maal/home/prefs";
import "@/components/maal/home/home.css";
import "./shell.css";
import "./look.css";
import { isFullOnly, onTabBar } from "@/components/maal/nav/sections";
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

/** How much room the page column has: "wide" fits a side panel, "row" also fits tabs and actions on one line. */
function usePageRoom(bare: boolean) {
  const body = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ wide: false, row: false });
  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth;
      const next = { wide: w >= 900, row: w >= 1060 };
      setRoom((r) => (r.wide === next.wide && r.row === next.row ? r : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bare]);
  return { body, room };
}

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

  const { body, room } = usePageRoom(bare);

  useEffect(() => { initPrivacy(); }, []);

  const main = useRef<HTMLElement>(null);
  const simple = useView() === "simple";
  useEffect(() => {
    if (simple && firstTimeSimple()) toast("Simple view on. Switch back anytime in the gear menu.");
  }, [simple]);

  if (bare) {
    return (
      <div className="mh-shell min-h-screen">
        <TabTitle />
        <TrainingConsentProvider>{children}<AiHost /></TrainingConsentProvider>
      </div>
    );
  }

  return (
    <div className="mh-shell as-frame min-h-screen flex" data-wide={room.wide || undefined} data-row={room.row || undefined}>
      <TabTitle />
      <Sidebar showAsk />
      <TrainingConsentProvider>
      <div ref={body} className="as-shell-body flex-1 min-w-0 flex flex-col">
        <MobileTopBar />
        {!isHome && <PageTop />}
        <main ref={main} tabIndex={-1} className="mh-main flex-1 min-w-0 outline-none">
          {simple && !locked && isFullOnly(location.pathname) && (
            <p className="as-fullnote mh-gutter-x" data-tabbed={onTabBar(location.pathname) || undefined}>Part of Full view. <button type="button" onClick={() => { setView("full"); main.current?.focus({ preventScroll: true }); }} aria-label="Switch to Full view">Switch</button></p>
          )}
          {/* Paywall once the trial ends unpaid (Figma 505:4288); Settings stays open. */}
          <MembershipGate>{children}</MembershipGate>
        </main>
        {!aiLocked && <AiHost />}
        <footer className="mh-app-footer mh-gutter-x py-4">
          <Disclaimer variant="inline"><FooterNoteSlot /></Disclaimer>
          {/* HEL-320: attribution the Logo.dev free plan asks for (logos are served via /api/v1/logos). */}
          <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground tracking-wide">
            <a href="https://www.logo.dev" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-[var(--mh-ink)]">Logos provided by Logo.dev</a>
          </p>
        </footer>
      </div>
      </TrainingConsentProvider>
      <MobileTabBar />
      {!locked && <AddAccountHost />}
      <ShellPanels />
    </div>
  );
}
