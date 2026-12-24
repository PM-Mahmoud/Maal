import { useEffect, useState } from "react";
import { CalendarClock, CircleAlert, CircleCheck, Eye, Landmark, LoaderCircle, Lock, Unplug, type LucideIcon } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { ACCOUNTS_CHANGED_EVENT } from "./api";
import { getBankFeeds, goToBank, type BankFeeds, type ConnectOutcome } from "./bankFeeds";

const POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Eye, title: "What you share", text: "Names, balances and transactions of the accounts you pick, plus scheduled payments and direct debits from them." },
  { icon: Lock, title: "Read-only", text: "You approve it with your bank. We never see your bank password and can’t move money." },
  { icon: CalendarClock, title: "For up to 12 months", text: "We remind you before it ends, so you can renew it or let it stop." },
  { icon: Unplug, title: "Stop at any time", text: "Disconnect in Accounts, and we delete the accounts and transactions your bank shared." },
];

/** Add account › Connect your bank: what sharing means, before leaving for the bank. */
export function ConnectStep({ provider, institution, onManual }: { provider: string; institution?: string; onManual: () => void }) {
  const [leaving, setLeaving] = useState(false);
  // Coming back with the browser's Back button can restore this page as it was left.
  useEffect(() => {
    const reset = () => setLeaving(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <div className="ac-connect">
      <ul className="ac-points">
        {POINTS.map((p) => (
          <li key={p.title}>
            <span className="ac-tile" aria-hidden><p.icon /></span>
            <span className="ac-option-text"><span className="ac-option-title">{p.title}</span><span className="ac-option-sub">{p.text}</span></span>
          </li>
        ))}
      </ul>
      <p className="ac-next">
        Next, we’ll take you to a secure page run by the accredited company that collects your bank data for us. Choose {institution || "your bank"} there, then approve sharing with your bank.
      </p>
      <button type="button" className="ac-btn ac-btn--block" disabled={leaving} onClick={() => { setLeaving(true); goToBank(provider); }}>
        {leaving ? "Opening…" : "Continue to secure page"}
      </button>
      <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onManual}>
        {institution ? `Add ${institution} by hand instead` : "Add an account by hand instead"}
      </button>
    </div>
  );
}

const POLL_MS = 3000;
const POLL_LIMIT = 40; // two minutes

/** The step people land on when they come back from their bank. */
export function ConnectResult({ outcome, onRetry, onManual, onDone }: {
  outcome: ConnectOutcome; onRetry: () => void; onManual: () => void; onDone: () => void;
}) {
  const [feeds, setFeeds] = useState<BankFeeds | null>(null);
  const [polls, setPolls] = useState(0);
  const connection = feeds?.connection ?? null;
  const waiting = outcome === "connected" && (!connection || connection.state === "importing");
  const slow = polls >= POLL_LIMIT;

  useEffect(() => {
    if (!waiting || slow) return;
    let live = true;
    const t = setTimeout(() => {
      getBankFeeds().then((f) => {
        if (!live) return;
        setFeeds(f);
        if (f.connection && f.connection.state !== "importing") window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      }).catch(() => {}).finally(() => { if (live) setPolls((n) => n + 1); });
    }, polls === 0 ? 0 : POLL_MS);
    return () => { live = false; clearTimeout(t); };
  }, [waiting, slow, polls]);

  if (outcome !== "connected") {
    const copy = outcome === "cancelled"
      ? { title: "No new bank was connected", text: "You left before you finished, so nothing new was shared." }
      : outcome === "no_consent"
        ? { title: "Your bank hasn’t confirmed yet", text: "If you approved sharing, your accounts can still arrive in the next few minutes. If you didn’t, you can try again." }
        : { title: "We couldn’t connect your bank", text: "Something went wrong on the way back from your bank. Please try again." };
    return (
      <div className="ac-soon" role="status">
        <span className="ac-lead-icon ac-lead-icon--lg">{outcome === "cancelled" ? <Landmark aria-hidden /> : <CircleAlert aria-hidden />}</span>
        <h3 className="ac-soon-title">{copy.title}</h3>
        <p className="ac-soon-text">{copy.text}</p>
        <button type="button" className="ac-btn ac-btn--block" onClick={onRetry}>Try again</button>
        <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onManual}>Add an account by hand instead</button>
      </div>
    );
  }

  if (waiting) {
    return (
      <div className="ac-soon" role="status">
        <span className="ac-lead-icon ac-lead-icon--lg"><LoaderCircle className={slow ? undefined : "ac-spin"} aria-hidden /></span>
        <h3 className="ac-soon-title">{slow ? "This is taking longer than usual" : "Bringing in your accounts"}</h3>
        <p className="ac-soon-text">
          {slow ? "Your bank is connected. Your accounts will appear in Accounts when they’re ready." : "Your bank is connected. This usually takes a minute or two, and carries on if you close this."}
        </p>
        <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onDone}>Go to Accounts</button>
      </div>
    );
  }

  const failed = connection?.state !== "connected";
  return (
    <div className="ac-soon" role="status">
      <span className="ac-lead-icon ac-lead-icon--lg">{failed ? <CircleAlert aria-hidden /> : <CircleCheck aria-hidden />}</span>
      <h3 className="ac-soon-title">{failed ? "Your accounts aren’t here yet" : "Your accounts are in"}</h3>
      <p className="ac-soon-text">
        {failed ? "Your bank is connected, but we couldn’t load your accounts. We’ll keep trying, so check Accounts later." : "Their balances now count in your net worth and your score. Older transactions can keep arriving for a while."}
      </p>
      {!failed && (
        <ul className="ac-banks">
          {connection?.banks.map((b) => (
            <li key={b.name}>
              <InstitutionLogo name={b.name} size={32} />
              <span className="ac-option-title">{b.name}</span>
              <span className="ac-option-sub">{b.accounts} {b.accounts === 1 ? "account" : "accounts"}</span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="ac-btn ac-btn--block" onClick={onDone}>Go to Accounts</button>
    </div>
  );
}
