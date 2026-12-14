import { AiHost } from "@/components/maal/ai/Host";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { handleUnauthenticated } from "@/integrations/api";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { TrainingConsentProvider } from "@/components/maal/app/TrainingConsentProvider";
import { TrainingNotice } from "@/components/maal/app/TrainingNotice";
import { initPrivacy } from "@/components/maal/home/prefs";
import "@/components/maal/home/home.css";
import "./shell.css";
import { Lightbulb, X } from "lucide-react";
import { SectionTabs } from "@/components/maal/nav/SectionTabs";
import { Sidebar } from "./Sidebar";
import { DesktopTopBar, MobileTabBar, MobileTopBar } from "./TopBar";
import { AddAccountHost } from "@/components/maal/accounts/AddAccountDialog";
import { OPEN_FEEDBACK_EVENT, OPEN_SUPPORT_EVENT } from "./SettingsMenu";
export { BetaBadge } from "./BetaBadge";
export { OPEN_SUPPORT_EVENT, OPEN_FEEDBACK_EVENT };

// Single source for the two contact details users see in-app. The old
// support@maal.app address had no MX record, so every mail sent to it bounced.
export const SUPPORT_EMAIL = "hello@hellomaal.com";
export const FOUNDER_CALENDAR_URL = "https://calendar.app.google/oh9aghBVTuQ4fvCH7";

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
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  // Full-screen pages without the shell (Personalise your answers, Figma 380:6494).
  const bare = location.pathname === "/app/advisor/personalise";
  const isHome = location.pathname === "/app" || location.pathname === "/app/";

  useEffect(() => {
    initPrivacy();
    const openSupport = () => setSupportOpen(true);
    const openFeedback = () => setFeedbackOpen(true);
    window.addEventListener(OPEN_SUPPORT_EVENT, openSupport);
    window.addEventListener(OPEN_FEEDBACK_EVENT, openFeedback);
    return () => {
      window.removeEventListener(OPEN_SUPPORT_EVENT, openSupport);
      window.removeEventListener(OPEN_FEEDBACK_EVENT, openFeedback);
    };
  }, []);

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
        <main className="mh-main flex-1 min-w-0"><SectionTabs /><TrainingConsentProvider><TrainingNotice />{children}</TrainingConsentProvider></main>
        <AiHost />
        <footer className="mh-app-footer mh-gutter-x border-t border-[var(--mh-line)] py-4">
          <Disclaimer variant="inline" />
        </footer>
      </div>
      <MobileTabBar />
      <AddAccountHost />
      {feedbackOpen && <FeedbackModal onClose={() => setFeedbackOpen(false)} />}
      {supportOpen && <SupportModal onClose={() => setSupportOpen(false)} />}
    </div>
  );
}

// Submissions go to the real POST /feedback endpoint (routes/feedback.js →
// feedback table). The generic /api/v1/:table route stubs unknown tables with
// a fake `{ ok: true }`, and there is no screenshot-attachment support anywhere
// in the backend — so the old supabase.from("feedback"|"support_reports")
// inserts silently discarded submissions and the upload control was fake.
async function postFeedback(message: string, page: string) {
  const r = await fetch("/feedback", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, page }),
  });
  if (r.status === 401) {
    handleUnauthenticated();
    throw new Error("Your session has expired — please sign in again.");
  }
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new Error(j?.error || "Could not send. Please try again.");
  }
}

/** Shared dialog frame (bg/elevated, 16px radius, Heading/S title). */
function ShellDialog({ title, description, closeLabel, onClose, initialFocus, children, footer }: {
  title: string; description: string; closeLabel: string; onClose: () => void;
  initialFocus: React.RefObject<HTMLTextAreaElement | null>; children: React.ReactNode; footer: React.ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(e) => { e.preventDefault(); initialFocus.current?.focus(); }}
          className="mh as-dialog"
        >
          <div className="as-dhead">
            <div>
              <DialogPrimitive.Title className="as-dtitle">{title}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="as-ddesc">{description}</DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close aria-label={closeLabel} className="as-dclose"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          <div className="as-dbody">{children}</div>
          <div className="as-dfoot">{footer}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function FounderNote({ text }: { text: string }) {
  return (
    <div className="as-note">
      <Lightbulb aria-hidden />
      <div>
        <strong>Want to talk to our founder?</strong>
        {text}{" "}
        <a href={FOUNDER_CALENDAR_URL} target="_blank" rel="noreferrer noopener">Book a call with Mahmoud</a>
      </div>
    </div>
  );
}

function useSubmit(send: (message: string) => Promise<void>, onClose: () => void) {
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    const message = value.trim();
    if (!message) return;
    setSubmitting(true);
    setError(null);
    try {
      await send(message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Please try again.");
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    onClose();
  }
  return { value, setValue, submitting, error, submit };
}

function FeedbackModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const f = useSubmit((m) => postFeedback(m, window.location.pathname), onClose);
  return (
    <ShellDialog
      title="Share feedback"
      description="Tell us what would make HelloMaal more useful for you."
      closeLabel="Close feedback dialog"
      onClose={onClose}
      initialFocus={ref}
      footer={<>
        <DialogPrimitive.Close asChild><button type="button" className="as-dbtn">Cancel</button></DialogPrimitive.Close>
        <button type="button" className="as-dbtn as-dbtn--primary" onClick={f.submit} disabled={!f.value.trim() || f.submitting}>
          {f.submitting ? "Sending…" : "Send feedback"}
        </button>
      </>}
    >
      <div className="as-field">
        <label htmlFor="feedback-message">Your feedback</label>
        <textarea id="feedback-message" ref={ref} value={f.value} onChange={(e) => f.setValue(e.target.value)} rows={5}
          placeholder="Share an idea, or tell us what isn't working" />
      </div>
      {f.error && <p role="alert" className="as-error">{f.error}</p>}
      <FounderNote text="Book a 30-minute call to share ideas, ask questions or just say hello." />
    </ShellDialog>
  );
}

function SupportModal({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // No support_reports table/route exists: persist through the real feedback
  // endpoint, tagged as a support report via the page field.
  const f = useSubmit((m) => postFeedback(m, `support:${window.location.pathname}`), onClose);
  return (
    <ShellDialog
      title="Support"
      description="Describe what went wrong and we'll look into it."
      closeLabel="Close support dialog"
      onClose={onClose}
      initialFocus={ref}
      footer={<>
        <DialogPrimitive.Close asChild><button type="button" className="as-dbtn">Cancel</button></DialogPrimitive.Close>
        <button type="button" className="as-dbtn as-dbtn--primary" onClick={f.submit} disabled={!f.value.trim() || f.submitting}>
          {f.submitting ? "Sending…" : "Send report"}
        </button>
      </>}
    >
      <div className="as-field">
        <label htmlFor="support-description">What happened?</label>
        <textarea id="support-description" ref={ref} value={f.value} onChange={(e) => f.setValue(e.target.value)} rows={5}
          placeholder="Include any error message you saw" />
      </div>
      {f.error && <p role="alert" className="as-error">{f.error}</p>}
      <p className="as-ddesc" style={{ margin: 0 }}>
        You can also email us at <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>
      <FounderNote text="For anything urgent or complicated, book a call and we'll sort it out together." />
    </ShellDialog>
  );
}
