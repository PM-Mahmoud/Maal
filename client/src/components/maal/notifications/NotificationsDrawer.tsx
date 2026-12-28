// Notifications drawer (Figma page 33: inbox 491:1840, settings 491:1980,
// changed + Save 491:2178). Opened from the gear menu (OPEN_NOTIFICATIONS_EVENT).
// Right panel on desktop, bottom sheet on phones (settings Drawer).
//
// Inbox: real rows from the `notifications` table, newest first; "New" until
// read; Mark all as read. Settings: email is the only channel (SMS = Soon);
// only emails HelloMaal really sends get a switch (daily portfolio summary),
// the other topics in the design say Soon; essential emails are always on.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Bell, ChartLine, CreditCard, Gift, Lock, Mail, Newspaper, Repeat, ShieldCheck, Smartphone, Sparkles, Target, Wallet,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { listNotifications, markNotificationsRead, NOTIFICATIONS_CHANGED_EVENT } from "@/lib/notifications.functions";
import { getNotificationPrefs, saveNotificationPrefs, type NotificationPrefs } from "@/lib/notification-prefs.functions";
import { Drawer } from "@/components/maal/settings/ui";
import { getSettingsProfile } from "@/components/maal/settings/api";
import { safeInternalLink, shortTime, splitMoney } from "./format";

type Notice = {
  id: number | string; type?: string; title: string; body?: string | null; data?: unknown; link?: string;
  read_at?: string | null; created_at: string;
};
export type NotificationsTab = "inbox" | "settings";

const TYPE_ICONS: { match: RegExp; icon: LucideIcon }[] = [
  { match: /budget|spend|category/i, icon: Wallet },
  { match: /bill|recurr|subscription/i, icon: Repeat },
  { match: /goal|forecast/i, icon: Target },
  { match: /ai|advisor|recap|insight/i, icon: Sparkles },
  { match: /invest|market|holding|price/i, icon: ChartLine },
  { match: /refer/i, icon: Gift },
  { match: /security|login|password/i, icon: ShieldCheck },
  { match: /member|billing|payment/i, icon: CreditCard },
];
const iconFor = (type?: string): LucideIcon => TYPE_ICONS.find((t) => t.match.test(type || ""))?.icon ?? Bell;

export function NotificationsDrawer({ open, onOpenChange, tab, onTab }: {
  open: boolean; onOpenChange: (o: boolean) => void; tab: NotificationsTab; onTab: (t: NotificationsTab) => void;
}) {
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Notifications">
      <div className="st-segtabs" role="tablist" aria-label="Notifications">
        {(["inbox", "settings"] as const).map((t) => (
          <button key={t} type="button" role="tab" id={`nt-tab-${t}`} aria-controls={`nt-panel-${t}`}
            aria-selected={tab === t} className="st-chip" onClick={() => onTab(t)}>
            {t === "inbox" ? "Inbox" : "Settings"}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`nt-panel-${tab}`} aria-labelledby={`nt-tab-${tab}`} className="nt-panel">
        {tab === "inbox" ? <Inbox onNavigate={() => onOpenChange(false)} /> : <Settings onSaved={() => onTab("inbox")} />}
      </div>
    </Drawer>
  );
}

function Inbox({ onNavigate }: { onNavigate: () => void }) {
  const [items, setItems] = useState<Notice[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [marking, setMarking] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setFailed(false);
    setItems(null);
    try { setItems((await listNotifications()) as Notice[]); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const unread = useMemo(() => (items ?? []).filter((n) => !n.read_at).map((n) => n.id), [items]);

  async function markRead(ids: Array<number | string>) {
    if (!ids.length) return;
    await markNotificationsRead(ids);
    const now = new Date().toISOString();
    setItems((list) => (list ? list.map((n) => (ids.includes(n.id) ? { ...n, read_at: now } : n)) : list));
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
  }
  async function markAll() {
    setMarking(true);
    try { await markRead(unread); } catch { toast.error("Couldn’t mark your notifications as read. Please try again."); }
    setMarking(false);
  }

  if (failed) {
    return (
      <div className="st-alert" data-tone="bad" role="alert">
        <span>We couldn’t load your notifications.</span>
        <button type="button" className="st-btn st-btn--secondary" onClick={() => void load()}>Try again</button>
      </div>
    );
  }
  if (items === null) {
    return <div aria-busy="true" aria-label="Loading notifications">{[0, 1, 2].map((i) => <div key={i} className="st-skel" style={{ minHeight: 64, marginBottom: 8 }} />)}</div>;
  }
  if (!items.length) {
    return (
      <div className="nt-empty">
        <span className="st-sec-tile"><Bell aria-hidden /></span>
        <p className="nt-empty-title">You’re all caught up</p>
        <p className="st-note">Changes to your password and two-step verification show here. More alerts are coming soon.</p>
      </div>
    );
  }

  return (
    <>
      <ul className="nt-list">
        {items.map((n) => {
          const Icon = iconFor(n.type);
          const href = safeInternalLink(n);
          const inner = (
            <>
              <span className="st-sec-tile"><Icon aria-hidden /></span>
              <span className="nt-text">
                <span className="nt-title">{n.title}</span>
                {n.body && (
                  <span className="nt-body">
                    {splitMoney(n.body).map((p, i) => (p.money ? <span key={i} className="mh-amount" data-sr-hidden="Hidden">{p.text}</span> : p.text))}
                  </span>
                )}
              </span>
              <span className="nt-meta">
                <time dateTime={n.created_at}>{shortTime(n.created_at)}</time>
                {!n.read_at && <span className="st-badge" data-tone="good">New</span>}
              </span>
            </>
          );
          return (
            <li key={n.id}>
              {href ? (
                <button type="button" className="nt-item nt-item--link" onClick={() => {
                  if (!n.read_at) void markRead([n.id]).catch(() => { /* best effort */ });
                  onNavigate();
                  void navigate({ to: href });
                }}>{inner}</button>
              ) : <div className="nt-item">{inner}</div>}
            </li>
          );
        })}
      </ul>
      <div className="nt-foot">
        <button type="button" className="st-btn st-btn--ghost st-btn--block" onClick={() => void markAll()} disabled={!unread.length || marking}>
          {marking ? "Marking…" : "Mark all as read"}
        </button>
      </div>
    </>
  );
}

const SOON_TOPICS: { label: string; icon: LucideIcon }[] = [
  { label: "Spending and budget alerts", icon: Wallet },
  { label: "Bills and recurring payments", icon: Repeat },
  { label: "Goals and forecast updates", icon: Target },
  { label: "HelloMaal AI recaps", icon: Sparkles },
  { label: "Referrals", icon: Gift },
  { label: "Product news", icon: Newspaper },
];

function Settings({ onSaved }: { onSaved: () => void }) {
  const [saved, setSaved] = useState<NotificationPrefs | null>(null);
  const [draft, setDraft] = useState<NotificationPrefs | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const p = await getNotificationPrefs();
      setSaved(p); setDraft(p);
    } catch { setFailed(true); }
    getSettingsProfile().then((pr) => setEmail(pr.email)).catch(() => { /* row still shows "Email" */ });
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (failed) {
    return (
      <div className="st-alert" data-tone="bad" role="alert">
        <span>We couldn’t load your notification settings.</span>
        <button type="button" className="st-btn st-btn--secondary" onClick={() => void load()}>Try again</button>
      </div>
    );
  }
  if (!draft || !saved) return <div className="st-skel" style={{ minHeight: 240 }} aria-busy="true" aria-label="Loading notification settings" />;

  const changed = (Object.keys(draft) as (keyof NotificationPrefs)[]).filter((k) => draft[k] !== saved[k]);
  const set = (k: keyof NotificationPrefs, v: boolean) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  async function save() {
    if (!changed.length || !draft) return;
    setSaving(true);
    try {
      const next = await saveNotificationPrefs(Object.fromEntries(changed.map((k) => [k, draft[k]])));
      setSaved(next); setDraft(next);
      toast.success("Notification settings saved.");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn’t save your notification settings. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="nt-settings">
      <h3 className="st-eyebrow">How we reach you</h3>
      <div className="nt-group">
        <ToggleRow icon={Mail} id="nt-email" label="Email" sub={email ?? "Your account email"} checked={draft.email_enabled} onChange={(v) => set("email_enabled", v)} />
        <SoonRow icon={Smartphone} label="SMS" sub="Text message alerts" />
      </div>

      <h3 className="st-eyebrow">What we send</h3>
      <div className="nt-group" data-off={!draft.email_enabled}>
        <ToggleRow icon={ChartLine} id="nt-digest" label="Daily portfolio summary" sub="A morning email with your net worth and HelloMaal Score."
          checked={draft.daily_digest && draft.email_enabled} disabled={!draft.email_enabled} onChange={(v) => set("daily_digest", v)} />
        {SOON_TOPICS.map((t) => <SoonRow key={t.label} icon={t.icon} label={t.label} />)}
      </div>
      {!draft.email_enabled && <p className="st-note">Email is off, so we’ll only send essential emails.</p>}

      <h3 className="st-eyebrow">Essential</h3>
      <div className="nt-group">
        <LockedRow icon={ShieldCheck} label="Account and security" sub="Log-in codes, password changes and security alerts. Always on." />
        <LockedRow icon={CreditCard} label="Membership and billing" sub="Receipts, renewals and payment problems. Always on." />
      </div>

      <div className="nt-foot">
        <button type="button" className="st-btn st-btn--lg st-btn--block" onClick={() => void save()} disabled={!changed.length || saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function ToggleRow({ icon: Icon, id, label, sub, checked, onChange, disabled }: {
  icon: LucideIcon; id: string; label: string; sub?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <div className="nt-row">
      <Icon className="nt-row-icon" aria-hidden />
      <span className="nt-row-text">
        <span id={`${id}-label`}>{label}</span>
        {sub && <span className="st-note" id={`${id}-sub`}>{sub}</span>}
      </span>
      <button type="button" role="switch" className="st-switch" aria-checked={checked} aria-labelledby={`${id}-label`}
        aria-describedby={sub ? `${id}-sub` : undefined} disabled={disabled} onClick={() => onChange(!checked)} />
    </div>
  );
}

function SoonRow({ icon: Icon, label, sub }: { icon: LucideIcon; label: string; sub?: string }) {
  return (
    <div className="nt-row" aria-disabled="true">
      <Icon className="nt-row-icon" aria-hidden />
      <span className="nt-row-text"><span>{label}</span>{sub && <span className="st-note">{sub}</span>}</span>
      <span className="st-badge" data-tone="quiet">Soon</span>
    </div>
  );
}

function LockedRow({ icon: Icon, label, sub }: { icon: LucideIcon; label: string; sub: string }) {
  return (
    <div className="nt-row">
      <Icon className="nt-row-icon" aria-hidden />
      <span className="nt-row-text"><span>{label}</span><span className="st-note">{sub}</span></span>
      <Lock className="nt-row-lock" aria-label="Always on" />
    </div>
  );
}
