// Settings → Membership (Figma page 33 "Settings & Plan", 488:30; signed off
// 13 Dec). Folds the old Plan & usage page into Settings: membership states
// (active 488:31, trial 488:393, trial ended 488:732, legacy Pro 488:1056,
// cancelled + reactivate 489:1265), "This month" HelloMaal AI usage (a bar and
// "Used N times", never the cap), What's included, the ⋯ menu, the two-step
// cancel flow (489:1053 Before you cancel, 489:1163 confirm), the switch between
// monthly and yearly at the next renewal (not in Figma) and the banners
// board (489:1589).
//
// Data: GET /billing/membership (Stripe, read-only), GET /api/v1/usage (plan,
// trial, usage). Actions: POST /billing/cancel, /billing/reactivate,
// /billing/switch, /billing/portal (Stripe billing portal, new tab), PUT /api/v1/notification-prefs
// (renewal reminder). Prices come from lib/membership.js via the usage API.
import { aud, useOffer } from "@/components/maal/checkout/offer";
import { yearlySaving } from "../../../../../shared/join-offer.mjs";
import BENEFITS from "../../../../../shared/membership-benefits.json";
import { AreaField } from "../form/Field";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Archive, CalendarSync, ChartSpline, CircleCheck, Clock, CreditCard, EllipsisVertical, Headphones, Hourglass, Info, Sparkles, Target, X,
} from "lucide-react";
import { toast } from "sonner";
import { OPEN_SUPPORT_EVENT } from "@/components/maal/app/SettingsMenu";
import { getUsage, type Usage } from "@/lib/usage.functions";
import { getNotificationPrefs, saveNotificationPrefs } from "@/lib/notification-prefs.functions";
import {
  APPLE_SUBSCRIPTIONS_URL, CANCEL_REASONS, cancelMembership, getMembership, openBillingPortal, reactivateMembership, switchMembership,
  type BillingInterval, type MembershipSummary,
} from "./api";
import { Card, Drawer, LoadError } from "./ui";

export type BillingBanner =
  | "success" | "already" | "switched" | "switch_undone" | "demo" | "downgraded" | "cancel_scheduled" | "reactivated" | "cancel" | "error" | "error_config" | "error_stripe";

const LONG = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Sydney" });
const DAY_MONTH = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", timeZone: "UTC" });
const TRIAL_DAYS = 14;
const BILLING_NAME: Record<BillingInterval, string> = { month: "monthly", year: "yearly" };

function longDate(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : LONG.format(d);
}

/** "2027-01-01" → "1 January". */
function resetLabel(ymd: string | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  return m ? DAY_MONTH.format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))) : "the 1st";
}

function useIsPhone() {
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 767.98px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767.98px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

type State = "active" | "cancelled" | "trial" | "ended" | "covered";

export function MembershipTab({ banner: initialBanner, onBannerShown }: { banner?: BillingBanner; onBannerShown?: () => void }) {
  const [m, setM] = useState<MembershipSummary | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<BillingBanner | undefined>(initialBanner);
  const [menuOpen, setMenuOpen] = useState(false);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [reactivating, setReactivating] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const phone = useIsPhone();
  const offer = useOffer();
  const prices = `${aud(offer.month)} a month, or ${aud(offer.year)} a year. That’s ${yearlySaving(offer)}.`;

  const load = useCallback(async () => {
    setError(null);
    try {
      const [summary, u] = await Promise.all([getMembership(), getUsage()]);
      setM(summary);
      setUsage(u);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load your membership.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // The ?billing= banner shows once; drop it from the address bar so a reload doesn't repeat it.
  useEffect(() => { if (initialBanner) onBannerShown?.(); }, [initialBanner]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!m || !usage) {
    return (
      <div className="st-body" style={{ marginTop: 0 }} aria-busy="true" aria-label="Loading your membership">
        <div className="st-skel" style={{ minHeight: 132 }} />
        <div className="st-skel" style={{ minHeight: 120 }} />
      </div>
    );
  }

  const trial = usage.trial;
  const state: State = m.paid ? (m.endsOn ? "cancelled" : "active") : usage.coveredByFamily ? "covered" : trial?.active ? "trial" : "ended";
  const ai = usage.features.advisor_messages;
  const renewsOn = m.renewsOn;
  // Bought in the iPhone app: only Apple can change or cancel it.
  const apple = m.managedBy === "apple";
  const manageWithApple = () => { setMenuOpen(false); window.open(APPLE_SUBSCRIPTIONS_URL, "_blank", "noopener"); };
  const endedOn = state === "ended" ? m.endedOn ?? null : null;
  const canSwitch = state === "active" && !!m.switchTo && !!renewsOn;
  const switchLabel = m.switchTo ? `${m.switchingTo ? "Keep" : "Switch to"} ${BILLING_NAME[m.switchTo]} billing` : "";

  const openSupport = () => { setMenuOpen(false); window.dispatchEvent(new Event(OPEN_SUPPORT_EVENT)); };
  async function manageBilling() {
    setMenuOpen(false);
    // Open the tab inside the click so pop-up blockers allow it, then point it at Stripe.
    const tab = window.open("about:blank", "_blank");
    try {
      const { url } = await openBillingPortal();
      if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url);
    } catch (e) {
      tab?.close();
      toast.error(e instanceof Error ? e.message : "We couldn’t open billing just now. Please try again.");
    }
  }
  async function reactivate() {
    setReactivating(true);
    try {
      await reactivateMembership();
      await load();
      setBanner("reactivated");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t reactivate your membership. Please try again.");
    } finally {
      setReactivating(false);
    }
  }

  const items = (inMenu: boolean) => (
    <>
      {apple && <MenuItem inMenu={inMenu} icon={<CreditCard aria-hidden />} label="Manage with Apple" onSelect={manageWithApple} />}
      {m.hasBilling && <MenuItem inMenu={inMenu} icon={<CreditCard aria-hidden />} label="Manage billing" onSelect={() => void manageBilling()} />}
      <MenuItem inMenu={inMenu} icon={<Headphones aria-hidden />} label="Get support" onSelect={openSupport} />
      {canSwitch && (
        <MenuItem inMenu={inMenu} icon={<CalendarSync aria-hidden />} label={switchLabel} onSelect={() => { setMenuOpen(false); setSwitchOpen(true); }} />
      )}
      {state === "active" && !apple && (
        <MenuItem inMenu={inMenu} danger icon={<X aria-hidden />} label="Cancel membership" onSelect={() => { setMenuOpen(false); setStep(1); }} />
      )}
    </>
  );
  const more = phone ? (
    <button type="button" className="st-iconbtn" aria-label="Membership options" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}>
      <EllipsisVertical aria-hidden />
    </button>
  ) : (
    <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="st-iconbtn" aria-label="Membership options"><EllipsisVertical aria-hidden /></button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} collisionPadding={16} className="mh st-menu">
          {items(true)}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );

  const trialEnds = trial?.endsAt ? new Date(trial.endsAt) : null;
  const trialStarted = trialEnds ? new Date(trialEnds.getTime() - TRIAL_DAYS * 86400000).toISOString() : null;
  const rows: { label: string; value: string }[] = state === "trial"
    ? [
      { label: "Plan", value: "HelloMaal Membership · Free trial" },
      ...(trialStarted ? [{ label: "Trial started", value: longDate(trialStarted)! }] : []),
      ...(trial?.endsAt ? [{ label: "Trial ends", value: longDate(trial.endsAt)! }] : []),
      { label: "Payment", value: "No card needed" },
    ]
    : state === "covered" ? [
      { label: "Plan", value: "HelloMaal Membership" },
      { label: "Paid by", value: "Your partner" },
    ]
    : state === "ended"
      ? [
        { label: "Plan", value: "No active membership" },
        ...(endedOn ? [{ label: "Membership ended", value: endedOn }]
          : trial?.endsAt ? [{ label: "Trial ended", value: longDate(trial.endsAt)! }] : []),
        { label: "Your data", value: "Kept safe in HelloMaal" },
        ...(endedOn ? [] : [{ label: "Payment", value: m.paymentMethod ?? "None on file" }]),
      ]
      : [
        { label: "Plan", value: m.plan ?? "HelloMaal Membership · Annual" },
        ...(m.memberSince ? [{ label: "Member since", value: m.memberSince }] : []),
        ...(state === "cancelled"
          ? [{ label: "Access until", value: m.endsOn! }]
          : renewsOn ? [{ label: "Renews on", value: m.price ? `${renewsOn} at A${m.price}` : renewsOn }] : []),
        ...(m.paymentMethod ? [{ label: "Payment method", value: m.paymentMethod }] : []),
      ];

  const badge = state === "active" || state === "covered" ? { icon: <CircleCheck aria-hidden />, label: "Active", tone: "good" }
    : state === "cancelled" ? { icon: <X aria-hidden />, label: "Cancelled", tone: "quiet" }
      : state === "trial" ? { icon: <Clock aria-hidden />, label: `Trial · ${trial!.daysLeft} day${trial!.daysLeft === 1 ? "" : "s"} left`, tone: "good" }
        : { icon: <Hourglass aria-hidden />, label: endedOn ? "Ended" : "Trial ended", tone: "quiet" };

  return (
    <div className="st-body" style={{ marginTop: 0 }}>
      {m.pastDue && (
        <Banner tone="bad">{apple ? "Apple couldn’t take your renewal payment. Update your card with Apple to keep your membership." : "We couldn’t take your renewal payment. Update your card in Manage billing to keep your membership."}</Banner>
      )}
      {banner && <BillingBannerView kind={banner} m={m} onDismiss={() => setBanner(undefined)} />}

      <Card label="Your membership" labelId="st-membership" aside={(
        <div className="st-head-aside">
          <span className="st-badge" data-tone={badge.tone}>{badge.icon}{badge.label}</span>
          <span className="st-spacer" />
          {more}
        </div>
      )}>
        <dl className="st-details" style={{ margin: 0 }}>
          {rows.map((r) => (
            <div key={r.label} className="st-detail"><dt><span>{r.label}</span></dt><dd style={{ margin: 0 }}><b>{r.value}</b></dd></div>
          ))}
        </dl>
        {m.legacy && (
          <p className="st-inline-note"><Info aria-hidden />{(m.plan ?? "This plan").replace(/^HelloMaal /, "").replace(/ ·.*$/, "")} is no longer sold. You keep it, with the same features, for as long as you stay subscribed.</p>
        )}
        {state === "active" && m.switchingTo && (
          <p className="st-inline-note"><CalendarSync aria-hidden />Your billing changes to {BILLING_NAME[m.switchingTo]} on {renewsOn}. Nothing is charged before then.</p>
        )}
        {canSwitch && (
          <button type="button" className="st-btn st-btn--secondary" style={{ marginTop: 16 }} onClick={() => setSwitchOpen(true)}>{switchLabel}</button>
        )}
      </Card>

      {state === "trial" && (
        <JoinCard title="Keep everything when your trial ends"
          text={`${prices} Renews automatically, cancel any time.`} />
      )}
      {state === "ended" && !apple && (
        <JoinCard title={endedOn ? "Your membership has ended" : "Your free trial has ended"}
          text={`Your accounts, goals and documents are still here. Join to pick up where you left off. ${prices}`} />
      )}
      {state === "cancelled" && !apple && (
        <section className="st-promo" aria-labelledby="st-reactivate">
          <h2 id="st-reactivate">Changed your mind?</h2>
          <p>Reactivate and your membership carries on as before. You won’t be charged until {m.endsOn}.</p>
          <button type="button" className="st-btn" onClick={() => void reactivate()} disabled={reactivating}>
            {reactivating ? "Reactivating…" : "Reactivate membership"}
          </button>
        </section>
      )}

      {state !== "ended" && (
        <Card label="This month" labelId="st-usage" aside={<span className="st-note">Resets {resetLabel(usage.resetsOn)}</span>}>
          <div className="st-usage-row">
            <Sparkles aria-hidden />
            <span className="st-usage-name">HelloMaal AI</span>
            <span className="st-note st-usage-count">Used {ai?.used ?? 0} time{(ai?.used ?? 0) === 1 ? "" : "s"}</span>
          </div>
          <div className="st-usage-bar" role="img" aria-label={`HelloMaal AI used ${ai?.used ?? 0} times this month${ai?.reached ? ", limit reached" : ""}`}>
            <span style={{ width: `${Math.max(0, Math.min(100, ai?.pct ?? 0))}%` }} />
          </div>
          <p className="st-note" style={{ marginTop: 12 }}>
            {ai?.reached
              ? `You’ve reached this month’s limit. It resets on ${resetLabel(usage.resetsOn)}. Everything else keeps working.`
              : "We’ll let you know if you reach this month’s limit."}
          </p>
        </Card>
      )}

      <Card label="What’s included" labelId="st-included">
        <ul className="st-checks">
          {BENEFITS.map((t) => <li key={t}><CircleCheck aria-hidden />{t}</li>)}
        </ul>
      </Card>

      {phone && (
        <Drawer open={menuOpen} onOpenChange={setMenuOpen} title="Membership options" variant="menu">
          {items(false)}
        </Drawer>
      )}

      {switchOpen && canSwitch && (
        <SwitchBilling to={m.switchTo!} undo={!!m.switchingTo} renewsOn={renewsOn!} offer={usage.offer} onClose={() => setSwitchOpen(false)}
          onDone={async () => {
            const undone = !!m.switchingTo;
            await load();
            setSwitchOpen(false);
            setBanner(undone ? "switch_undone" : "switched");
          }} />
      )}
      {step === 1 && (
        <BeforeYouCancel renewsOn={renewsOn} monthly={m.interval === "month"} onClose={() => setStep(0)} onContinue={() => setStep(2)} />
      )}
      {step === 2 && (
        <ConfirmCancel renewsOn={renewsOn} onClose={() => setStep(0)} onDone={async (outcome) => {
          setStep(0);
          await load();
          setBanner(outcome === "downgraded" ? "downgraded" : "cancel_scheduled");
        }} />
      )}
    </div>
  );
}

function JoinCard({ title, text }: { title: string; text: string }) {
  return (
    <section className="st-promo" aria-labelledby="st-join">
      <h2 id="st-join">{title}</h2>
      <p>{text}</p>
      <Link to="/subscribe" className="st-btn">Join HelloMaal</Link>
    </section>
  );
}

function Banner({ tone, children, onDismiss }: { tone: "good" | "bad"; children: ReactNode; onDismiss?: () => void }) {
  return (
    <div className="st-banner" data-tone={tone} role="status">
      {tone === "good" ? <CircleCheck aria-hidden /> : <Info aria-hidden />}
      <span>{children}</span>
      {onDismiss && <button type="button" className="st-iconbtn" aria-label="Dismiss" onClick={onDismiss}><X aria-hidden /></button>}
    </div>
  );
}

function BillingBannerView({ kind, m, onDismiss }: { kind: BillingBanner; m: MembershipSummary; onDismiss: () => void }) {
  const until = m.endsOn ?? m.renewsOn;
  const copy: Record<BillingBanner, { tone: "good" | "bad"; text: string }> = {
    success: { tone: "good", text: "Payment received. Welcome to HelloMaal, your membership is active." },
    already: { tone: "good", text: "You already have a membership, so nothing was charged." },
    switched: { tone: "good", text: m.switchingTo ? `Done. Your billing changes to ${BILLING_NAME[m.switchingTo]} on ${m.renewsOn}.` : "Done. Your billing changes at your next renewal." },
    switch_undone: { tone: "good", text: "Done. Your billing stays as it was." },
    demo: { tone: "good", text: "Membership turned on for testing. No payment was taken." },
    reactivated: { tone: "good", text: m.renewsOn ? `Welcome back. Your membership will renew on ${m.renewsOn}.` : "Welcome back. Your membership will renew as before." },
    cancel_scheduled: { tone: "good", text: until ? `Your membership won’t renew. You keep full access until ${until}.` : "Your membership won’t renew. You keep full access until the end of the period you’ve paid for." },
    downgraded: { tone: "good", text: "Your membership has ended. Your data is still here whenever you’re ready to come back." },
    cancel: { tone: "bad", text: "Checkout was cancelled, so your membership hasn’t changed." },
    error: { tone: "bad", text: "Something went wrong with checkout. Nothing was charged. Please try again." },
    error_config: { tone: "bad", text: "Payments aren’t fully set up yet, so checkout couldn’t start. Nothing was charged. Please contact support." },
    error_stripe: { tone: "bad", text: "Something went wrong with checkout. Nothing was charged. Please try again." },
  };
  const c = copy[kind];
  return c ? <Banner tone={c.tone} onDismiss={onDismiss}>{c.text}</Banner> : null;
}

/** Centred dialog with a title row and close button (Figma 489:1053 / 489:1163). */
function FlowDialog({ title, onClose, children, busy }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className="mh st-dialog st-dialog--flow" aria-describedby={undefined}>
          <div className="st-dialog-head">
            <DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>
            <DialogPrimitive.Close className="st-iconbtn" aria-label="Close" disabled={busy}><X aria-hidden /></DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Monthly to yearly or back, from the next renewal. Also undoes a switch that is still waiting. */
function SwitchBilling({ to, undo, renewsOn, offer, onClose, onDone }: {
  to: BillingInterval; undo: boolean; renewsOn: string; offer: Usage["offer"]; onClose: () => void; onDone: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = BILLING_NAME[to];
  const price = to === "year" ? `A${offer.year} a year` : `A${offer.month} a month`;

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await switchMembership(to);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn’t switch your membership just now. Nothing has changed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <FlowDialog title={undo ? `Keep ${name} billing?` : `Switch to ${name} billing?`} onClose={onClose} busy={busy}>
      <p>
        You won’t be charged today. {undo ? "Your membership renews" : "You’ve already paid up to your next renewal, so the change starts"} on {renewsOn} at {price}, and
        then renews every {to} until you cancel.
      </p>
      {error && <p className="st-err" role="alert">{error}</p>}
      <div className="st-dialog-foot">
        <button type="button" className="st-btn st-btn--secondary" onClick={onClose} disabled={busy}>Not now</button>
        <button type="button" className="st-btn" onClick={() => void confirm()} disabled={busy}>{busy ? "Saving…" : `${undo ? "Keep" : "Switch to"} ${name}`}</button>
      </div>
    </FlowDialog>
  );
}

function BeforeYouCancel({ renewsOn, monthly, onClose, onContinue }: { renewsOn: string | null; monthly: boolean; onClose: () => void; onContinue: () => void }) {
  const [remind, setRemind] = useState<boolean | null>(null);
  const initial = useRef<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    getNotificationPrefs().then((p) => { initial.current = p.renewal_reminder; setRemind(p.renewal_reminder); }).catch(() => setRemind(false));
  }, []);

  async function keep() {
    if (remind !== null && remind !== initial.current) {
      setSaving(true);
      try {
        await saveNotificationPrefs({ renewal_reminder: remind, ...(remind ? { email_enabled: true } : {}) });
        toast.success(remind ? "We’ll email you 30 days before your membership renews." : "Renewal reminder turned off.");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Couldn’t save your reminder. Please try again.");
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    onClose();
  }

  return (
    <FlowDialog title="Before you cancel" onClose={onClose} busy={saving}>
      <p>You keep everything until {renewsOn ?? "the end of the period you’ve paid for"}. After that, you’ll lose access to:</p>
      <ul className="st-lose">
        <li><Sparkles aria-hidden />HelloMaal AI answers based on your data</li>
        <li><ChartSpline aria-hidden />Forecast and Financial health</li>
        <li><Target aria-hidden />Budget and goal tracking</li>
        <li><Archive aria-hidden />Adding new files to your Vault</li>
      </ul>
      {/* Monthly members renew every month, so the 30-day reminder is for yearly ones (lib/renewal-reminder.js). */}
      {!monthly && (
        <label className="st-check">
          <input type="checkbox" checked={!!remind} disabled={remind === null} onChange={(e) => setRemind(e.target.checked)} />
          <span>Remind me 30 days before my membership renews</span>
        </label>
      )}
      <div className="st-dialog-stack">
        <button type="button" className="st-btn st-btn--lg st-btn--block" onClick={() => void keep()} disabled={saving}>
          {saving ? "Saving…" : "Keep my membership"}
        </button>
        <button type="button" className="st-btn st-btn--lg st-btn--block st-btn--ghost" onClick={onContinue} disabled={saving}>Continue to cancel</button>
      </div>
    </FlowDialog>
  );
}

function ConfirmCancel({ renewsOn, onClose, onDone }: {
  renewsOn: string | null; onClose: () => void; onDone: (outcome: "cancel_scheduled" | "downgraded") => void | Promise<void>;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const r = await cancelMembership(reason, details.trim());
      await onDone(r.outcome);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn’t cancel your membership. Nothing has changed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <FlowDialog title="Cancel your membership?" onClose={onClose} busy={busy}>
      <p>
        Your membership won’t renew. You keep full access until {renewsOn ?? "the end of the period you’ve paid for"}, and you won’t be charged again.
      </p>
      <fieldset className="st-chips-field">
        <legend>What’s the main reason? (optional)</legend>
        <div className="st-chips">
          {CANCEL_REASONS.map((r) => (
            <button key={r.value} type="button" className="st-chip" aria-pressed={reason === r.value}
              onClick={() => setReason((v) => (v === r.value ? null : r.value))}>{r.label}</button>
          ))}
        </div>
      </fieldset>
      <AreaField label="Anything else we should know? (optional)" maxLength={1000} placeholder="Tell us more" value={details} onChange={setDetails} />
      {error && <p className="st-err" role="alert">{error}</p>}
      <div className="st-dialog-foot">
        <button type="button" className="st-btn st-btn--secondary" onClick={onClose} disabled={busy}>Keep membership</button>
        <button type="button" className="st-btn st-btn--danger-solid" onClick={() => void confirm()} disabled={busy}>
          <X aria-hidden />{busy ? "Cancelling…" : "Cancel membership"}
        </button>
      </div>
    </FlowDialog>
  );
}

function MenuItem({ icon, label, onSelect, danger, inMenu }: {
  icon: ReactNode; label: string; onSelect: () => void; danger?: boolean; inMenu: boolean;
}) {
  const cls = `st-menu-item${danger ? " st-menu-item--danger" : ""}`;
  // In the desktop dropdown each row is a Radix menu item (arrow keys, typeahead), which fires onSelect itself.
  if (inMenu) {
    return (
      <DropdownMenu.Item asChild onSelect={(e) => { e.preventDefault(); onSelect(); }}>
        <button type="button" className={cls}>{icon}<span>{label}</span></button>
      </DropdownMenu.Item>
    );
  }
  return <button type="button" className={cls} onClick={onSelect}>{icon}<span>{label}</span></button>;
}
