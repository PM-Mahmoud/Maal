import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, Clock, Lock, LogOut, X } from "lucide-react";
import { OPEN_AI_EVENT } from "@/components/maal/ai/api";
import { InviteLine } from "@/components/maal/family/InviteLine";
import { getIncoming, type IncomingInvite } from "@/components/maal/family/api";
import { useLogout } from "@/components/maal/app/Logout";
import { MaalMark } from "@/components/maal/MaalMark";
import { usePrivacy } from "@/components/maal/home/prefs";
import BENEFITS from "../../../../../shared/membership-benefits.json";
import { savedLine, yearlySaving } from "../../../../../shared/join-offer.mjs";
import { aud, isJoinOfferDue, markJoinOfferSeen, useOffer, type Offer } from "./offer";
import { dayCount, useEndedLabel, useMembership, usePaywallLock } from "./useMembership";
import "./membership.css";

// In-app membership prompts (Figma page 34, 501:370):
// - TrialChip: "9 days left" in Home's header while the trial runs.
// - JoinPopup (Join pop-up 505:3790): Home, once with 3 days of the trial left
//   and once more with 1, or any time from the chip.
// - MembershipGate (Paywall 505:4288, closed 505:4786): every app page once the
//   trial has ended unpaid. The page itself is never drawn and loads no
//   data; blurred blank cards stand in for it. A locked bar keeps Join, Membership and Log out in reach so nobody is ever stuck.
//   Settings stays open (manage or delete the account, see Membership).

const JOIN_URL = "/subscribe?from=dashboard";

// Focus the dialog itself on open (not the ✕), so the first Tab reaches it.
const focusSelf = (e: Event) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); };

// Monthly leads (the smaller number); the yearly price sits right under it.
function priceLine(offer: Offer) {
  return {
    amount: aud(offer.month),
    per: "a month",
    then: `Or ${aud(offer.year)} a year. That’s ${yearlySaving(offer)}. Cancel anytime.`,
  };
}

/* ── Trial chip ───────────────────────────────────────────────────── */
const OPEN_JOIN_EVENT = "maal:join-offer";

/** "9 days left" beside Home's header buttons; opens the Join pop-up. */
export function TrialChip() {
  const usage = useMembership();
  if (useLocation().pathname.replace(/\/+$/, "") !== "/app") return null;
  if (!usage || usage.paid || !usage.trial?.active) return null;
  const left = `${dayCount(usage.trial.daysLeft)} left`;
  return (
    <button type="button" className="mg-chip" aria-haspopup="dialog" aria-label={`${left} in your trial. See membership`}
      onClick={(e) => window.dispatchEvent(new CustomEvent(OPEN_JOIN_EVENT, { detail: e.currentTarget }))}>
      <Clock aria-hidden="true" />{left}
    </button>
  );
}

/* ── Join pop-up ──────────────────────────────────────────────────── */
export function JoinPopup() {
  const usage = useMembership();
  const offer = useOffer();
  const [open, setOpen] = useState(false);
  // The chip that opened it, to give focus back to.
  const from = useRef<HTMLElement | null>(null);
  // The Add account dialog is open on this address: one dialog at a time.
  const addingAccount = useLocation().pathname === "/app/accounts/connect";

  useEffect(() => {
    if (addingAccount || !usage || usage.paid || usage.paywalled || !isJoinOfferDue(usage.trial)) return;
    markJoinOfferSeen(usage.trial); // on opening, so a reload or a second tab doesn't show it again
    setOpen(true);
  }, [usage, addingAccount]);

  useEffect(() => {
    const show = (e: Event) => { from.current = (e as CustomEvent<HTMLElement>).detail; setOpen(true); };
    window.addEventListener(OPEN_JOIN_EVENT, show);
    return () => window.removeEventListener(OPEN_JOIN_EVENT, show);
  }, []);

  const later = () => setOpen(false);
  if (!usage?.trial?.active) return null;
  const p = priceLine(offer);
  const freeUntil = dayMonth(usage.trial.endsAt);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => { if (!o) later(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="as-scrim" />
        <DialogPrimitive.Content className="mh mg mg-dialog" aria-describedby="mg-join-body" onOpenAutoFocus={focusSelf}
          onCloseAutoFocus={(e) => { e.preventDefault(); from.current?.focus(); from.current = null; }}>
          <DialogPrimitive.Close className="mg-close" aria-label="Close"><X aria-hidden="true" /></DialogPrimitive.Close>
          <MaalMark size={36} className="mg-appicon" />
          <p className="mg-eyebrow">HelloMaal membership</p>
          <DialogPrimitive.Title className="mg-title">Keep everything after your trial</DialogPrimitive.Title>
          <p id="mg-join-body" className="mg-body">
            {dayCount(usage.trial.daysLeft)} left. Join to keep your numbers, goals and chats.
          </p>
          <Price p={p} />
          <ul className="mg-list">
            {BENEFITS.map((b) => <li key={b}><Check aria-hidden="true" />{b}</li>)}
          </ul>
          <div className="mg-actions">
            <a href={JOIN_URL} className="mg-btn mg-btn--block">Join today</a>
            {/* Joining charges the card straight away, trial days left or not. */}
            {freeUntil && <p className="mg-fine">Your trial runs until {freeUntil}. If you join today, you pay today.</p>}
            <button type="button" className="mg-text-btn" onClick={later}>Maybe later</button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/* ── Paywall ──────────────────────────────────────────────────────── */
export function MembershipGate({ children }: { children: ReactNode }) {
  const paywalled = !!useMembership()?.paywalled;
  const offer = useOffer();
  const [dismissed, setDismissed] = useState(false);
  const [asked, setAsked] = useState(false);
  const { logout, pending: loggingOut } = useLogout();

  const locked = usePaywallLock();
  const endedLabel = useEndedLabel(paywalled);
  const saved = useSaved(paywalled);
  // A partner's membership may cover them, so an invite comes before the offer.
  // Read again on the way back from Settings, where they may have answered it.
  const [invite, setInvite] = useState<IncomingInvite | null | undefined>(undefined);
  useEffect(() => {
    if (!locked) return;
    let live = true;
    getIncoming().then((list) => { if (live) setInvite(list[0] ?? null); }).catch(() => { if (live) setInvite(null); });
    return () => { live = false; };
  }, [locked]);

  // HelloMaal AI is locked everywhere, Settings included (AppShell leaves its
  // host out), so asking for it by button or ⌘/ brings up the offer instead.
  useEffect(() => {
    if (!paywalled) return;
    const onAsk = () => setAsked(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "/") { e.preventDefault(); onAsk(); }
    };
    window.addEventListener(OPEN_AI_EVENT, onAsk);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_AI_EVENT, onAsk);
      document.removeEventListener("keydown", onKey);
    };
  }, [paywalled]);

  if (!paywalled) return <>{children}</>;

  const p = priceLine(offer);
  const cardOpen = asked || (locked && !dismissed && invite === null);
  const closeCard = () => { setAsked(false); if (locked) setDismissed(true); };

  return (
    <>
      {!locked ? children : <>
      {invite && <div className="mh mh-gutter-x fm-locked"><InviteLine from={invite.invited_by_name} /></div>}
      <div className="mg mg-locked" role="region" aria-label="Membership">
        <Lock className="mg-locked-icon" aria-hidden="true" />
        <p className="mg-locked-text"><strong>{endedLabel}.</strong> <span>Your data is saved and waiting for you.</span></p>
        <div className="mg-locked-actions">
          <a href={JOIN_URL} className="mg-btn mg-btn--sm">Join HelloMaal</a>
          {!cardOpen && <button type="button" className="mg-btn mg-btn--sm mg-btn--secondary" onClick={() => setAsked(true)}>Show offer</button>}
          <a href="/app/settings/membership" className="mg-btn mg-btn--sm mg-btn--secondary">Membership</a>
          <button type="button" className="mg-btn mg-btn--sm mg-btn--ghost" onClick={() => void logout()} disabled={loggingOut}>
            <LogOut aria-hidden="true" />Log out
          </button>
        </div>
      </div>

      <div className="mg-blur mh-gutter-x" aria-hidden="true">
        {["lg", "sm", "sm", "lg"].map((size, i) => (
          <div key={i} className={`mh-card mg-stand-in mg-stand-in--${size}`}><i /><i /><i /></div>
        ))}
      </div>
      </>}

      <DialogPrimitive.Root open={cardOpen} onOpenChange={(o) => { if (!o) closeCard(); }}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="mg-veil" />
          <DialogPrimitive.Content className="mh mg mg-dialog" aria-describedby="mg-pay-body" onOpenAutoFocus={focusSelf}>
            <DialogPrimitive.Close className="mg-close" aria-label="Close"><X aria-hidden="true" /></DialogPrimitive.Close>
            <span className="mg-tile" aria-hidden="true"><Lock /></span>
            <p className="mg-eyebrow">{endedLabel}</p>
            <DialogPrimitive.Title className="mg-title">Join HelloMaal to keep going</DialogPrimitive.Title>
            {/* Space is kept while the figures load, so the line never swaps under the reader. */}
            <p id="mg-pay-body" className="mg-body" style={saved ? undefined : { visibility: "hidden" }}>{saved ?? "Your accounts, goals and chats are saved."} Join to pick up right where you left off.</p>
            <Price p={p} />
            <div className="mg-actions">
              <a href={JOIN_URL} className="mg-btn mg-btn--block">Join today</a>
              <button type="button" className="mg-text-btn" onClick={closeCard}>Not now</button>
            </div>
            <p className="mg-fine">{locked
              ? "Your dashboard stays locked until you join. You can still reach Membership and log out from the bar at the top."
              : "Your dashboard and HelloMaal AI stay locked until you join. Settings stays open."}</p>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

/** "8 January", in Sydney time. */
function dayMonth(iso: string | null): string | null {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "Australia/Sydney" });
}

/** "Your A$102,059 and 6 goals are saved.", from the member's own accounts and goals. */
function useSaved(locked: boolean): string | null {
  const hidden = usePrivacy();
  const [saved, setSaved] = useState<{ netWorth: number | null; goals: number | null } | null>(null);
  useEffect(() => {
    if (!locked) return;
    let live = true;
    // Loaded only once locked, so members in good standing never fetch this code.
    void import("./saved").then((m) => m.loadSaved()).catch(() => ({ netWorth: null, goals: null })).then((s) => { if (live) setSaved(s); });
    return () => { live = false; };
  }, [locked]);
  return saved && savedLine({ ...saved, hidden });
}

function Price({ p }: { p: ReturnType<typeof priceLine> }) {
  return (
    <div className="mg-price">
      <p><span className="mg-amount">{p.amount}</span> <span className="mg-per">{p.per}</span></p>
      <p className="mg-then">{p.then}</p>
    </div>
  );
}
