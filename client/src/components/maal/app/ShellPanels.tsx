// Shell-wide pop-ups from the Settings menu (Figma page 33): Notifications
// drawer (491:1840), Support drawer (491:2754, pre-filled data request
// 491:2861), Share feedback dialog + toast (491:2968) and the Log out
// confirm (491:3071). Mounted once by AppShell; any page opens them with the
// window events exported from SettingsMenu.tsx.
//
// Support and feedback save through POST /feedback (feedback table, team
// email with reply-to the member). Support pages are tagged support:<topic>.
import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronDown, LifeBuoy, X } from "lucide-react";
import { toast } from "sonner";
import { handleUnauthenticated } from "@/integrations/api";
import { NotificationsDrawer, type NotificationsTab } from "@/components/maal/notifications/NotificationsDrawer";
import { Drawer } from "@/components/maal/settings/ui";
import { getSettingsProfile } from "@/components/maal/settings/api";
import { OPEN_FEEDBACK_EVENT, OPEN_LOGOUT_EVENT, OPEN_NOTIFICATIONS_EVENT, OPEN_SUPPORT_EVENT } from "./SettingsMenu";
import { useLogout } from "./Logout";

export const SUPPORT_EMAIL = "hello@hellomaal.com";

export type SupportTopic = "general" | "not-working" | "membership" | "data-request";
export const SUPPORT_TOPICS: { value: SupportTopic; label: string }[] = [
  { value: "general", label: "General question" },
  { value: "not-working", label: "Something isn’t working" },
  { value: "membership", label: "Membership and billing" },
  { value: "data-request", label: "Request a copy of my data" },
];
export type SupportDetail = { topic?: SupportTopic; message?: string };

/** Open the Support drawer, optionally pre-filled (Privacy & Security › Request your data). */
export function openSupport(detail: SupportDetail = {}) {
  window.dispatchEvent(new CustomEvent<SupportDetail>(OPEN_SUPPORT_EVENT, { detail }));
}

async function postFeedback(message: string, page: string) {
  const r = await fetch("/feedback", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, page }),
  });
  if (r.status === 401) {
    handleUnauthenticated();
    throw new Error("Your session has expired. Please log in again.");
  }
  if (!r.ok) {
    const j = await r.json().catch(() => null);
    throw new Error(j?.error || "Could not send. Please try again.");
  }
}

export function ShellPanels() {
  const [notif, setNotif] = useState<{ open: boolean; tab: NotificationsTab }>({ open: false, tab: "inbox" });
  const [support, setSupport] = useState<{ open: boolean; detail: SupportDetail; key: number }>({ open: false, detail: {}, key: 0 });
  const [feedback, setFeedback] = useState(false);
  const [logout, setLogout] = useState(false);

  useEffect(() => {
    const onNotif = (e: Event) => setNotif({ open: true, tab: ((e as CustomEvent).detail?.tab as NotificationsTab) || "inbox" });
    const onSupport = (e: Event) => setSupport((s) => ({ open: true, detail: ((e as CustomEvent).detail as SupportDetail) || {}, key: s.key + 1 }));
    const onFeedback = () => setFeedback(true);
    const onLogout = () => setLogout(true);
    window.addEventListener(OPEN_NOTIFICATIONS_EVENT, onNotif);
    window.addEventListener(OPEN_SUPPORT_EVENT, onSupport);
    window.addEventListener(OPEN_FEEDBACK_EVENT, onFeedback);
    window.addEventListener(OPEN_LOGOUT_EVENT, onLogout);
    return () => {
      window.removeEventListener(OPEN_NOTIFICATIONS_EVENT, onNotif);
      window.removeEventListener(OPEN_SUPPORT_EVENT, onSupport);
      window.removeEventListener(OPEN_FEEDBACK_EVENT, onFeedback);
      window.removeEventListener(OPEN_LOGOUT_EVENT, onLogout);
    };
  }, []);

  return (
    <>
      <NotificationsDrawer open={notif.open} onOpenChange={(o) => setNotif((n) => ({ ...n, open: o }))}
        tab={notif.tab} onTab={(tab) => setNotif((n) => ({ ...n, tab }))} />
      <SupportDrawer key={support.key} open={support.open} detail={support.detail} onOpenChange={(o) => setSupport((s) => ({ ...s, open: o }))} />
      {feedback && <FeedbackDialog onClose={() => setFeedback(false)} />}
      {logout && <LogoutDialog onClose={() => setLogout(false)} />}
    </>
  );
}

function SupportDrawer({ open, detail, onOpenChange }: { open: boolean; detail: SupportDetail; onOpenChange: (o: boolean) => void }) {
  const [topic, setTopic] = useState<SupportTopic>(detail.topic ?? "general");
  const [message, setMessage] = useState(detail.message ?? "");
  const [email, setEmail] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    getSettingsProfile().then((p) => {
      if (!live) return;
      setEmail(p.email);
      // The data request is written for the member, signed with their name.
      if (detail.topic === "data-request" && !detail.message) {
        const name = p.legal_name || p.display_name || "";
        setMessage(`Hi HelloMaal team, please send me a copy of the personal information you hold about me. Thanks${name ? `, ${name}` : ""}`);
      }
    }).catch(() => {
      if (live && detail.topic === "data-request" && !detail.message) {
        setMessage("Hi HelloMaal team, please send me a copy of the personal information you hold about me. Thanks");
      }
    });
    return () => { live = false; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function send() {
    const text = message.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    const label = SUPPORT_TOPICS.find((t) => t.value === topic)?.label ?? "General question";
    try {
      await postFeedback(`Topic: ${label}\n\n${text}`, `support:${topic}:${window.location.pathname}`);
      onOpenChange(false);
      toast.success(topic === "data-request" ? "Request sent. We’ll email you a copy of your data." : "Message sent. We’ll reply by email.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Support"
      description={`Send us a message and we’ll reply by email. You can also write to ${SUPPORT_EMAIL}.`}
      footer={(
        <button type="button" className="st-btn st-btn--lg st-btn--block" onClick={() => void send()} disabled={!message.trim() || sending}>
          {sending ? "Sending…" : "Send message"}
        </button>
      )}>
      <div className="st-field">
        <label className="st-flabel" htmlFor="sp-topic">Topic</label>
        <select id="sp-topic" className="st-input" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)}>
          {SUPPORT_TOPICS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <ChevronDown className="st-field-chev" aria-hidden />
      </div>
      <div className="st-field st-field--area">
        <label className="st-flabel" htmlFor="sp-message">Message</label>
        <textarea id="sp-message" className="st-input" rows={6} maxLength={4000} placeholder="How can we help?"
          value={message} onChange={(e) => setMessage(e.target.value)} />
      </div>
      <p className="st-note">{email ? `We’ll reply to ${email}` : "We’ll reply to your account email"}</p>
      {error && <p className="st-err" role="alert">{error}</p>}
      <div className="nt-row sp-help" aria-disabled="true">
        <LifeBuoy className="nt-row-icon" aria-hidden />
        <span className="nt-row-text"><span>Help centre</span></span>
        <span className="st-badge" data-tone="quiet">Soon</span>
      </div>
    </Drawer>
  );
}

const FEEDBACK_TYPES = [
  { value: "idea", label: "Idea" },
  { value: "not-working", label: "Something’s not working" },
  { value: "other", label: "Other" },
] as const;

function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const [type, setType] = useState<(typeof FEEDBACK_TYPES)[number]["value"] | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    const message = text.trim();
    if (!message) return;
    setSending(true);
    setError(null);
    const label = FEEDBACK_TYPES.find((t) => t.value === type)?.label;
    try {
      await postFeedback(label ? `Type: ${label}\n\n${message}` : message, window.location.pathname);
      onClose();
      toast.success("Thanks, your feedback has been sent.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Please try again.");
      setSending(false);
    }
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o && !sending) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className="mh st-dialog st-dialog--flow">
          <div className="st-dialog-head">
            <DialogPrimitive.Title asChild><h2>Share feedback</h2></DialogPrimitive.Title>
            <DialogPrimitive.Close className="st-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          <DialogPrimitive.Description asChild><p>Tell us what’s working and what isn’t. Every message is read by the team.</p></DialogPrimitive.Description>
          <div className="st-chips" role="group" aria-label="Type of feedback">
            {FEEDBACK_TYPES.map((t) => (
              <button key={t.value} type="button" className="st-chip" aria-pressed={type === t.value}
                onClick={() => setType((v) => (v === t.value ? null : t.value))}>{t.label}</button>
            ))}
          </div>
          <div className="st-field st-field--area" style={{ marginTop: 12 }}>
            <label className="st-flabel" htmlFor="fb-message">Your feedback</label>
            <textarea id="fb-message" className="st-input" rows={5} maxLength={4000} autoFocus
              placeholder="Share an idea, or tell us what isn’t working" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {error && <p className="st-err" role="alert">{error}</p>}
          <div className="st-dialog-foot">
            <button type="button" className="st-btn st-btn--secondary" onClick={onClose} disabled={sending}>Cancel</button>
            <button type="button" className="st-btn" onClick={() => void send()} disabled={!text.trim() || sending}>
              {sending ? "Sending…" : "Send feedback"}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function LogoutDialog({ onClose }: { onClose: () => void }) {
  const { logout, pending, error } = useLogout();
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className="mh st-dialog">
          <DialogPrimitive.Title asChild><h2>Log out of HelloMaal?</h2></DialogPrimitive.Title>
          <DialogPrimitive.Description asChild><p>You’ll need to log in again on this device. Your data stays safe.</p></DialogPrimitive.Description>
          {error && <p className="st-err" role="alert">{error}</p>}
          <div className="st-dialog-foot">
            <button type="button" className="st-btn st-btn--secondary" onClick={onClose} disabled={pending}>Cancel</button>
            <button type="button" className="st-btn" onClick={() => void logout()} disabled={pending}>{pending ? "Logging out…" : "Log out"}</button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
