import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ChartLine, ChevronRight, CircleAlert, CircleCheck, Copy, Eye, KeyRound, LoaderCircle, Plus, Search, TriangleAlert, Unplug, type LucideIcon } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { HomeCard } from "@/components/maal/home/HomeCard";
import { aud, updatedLabel } from "@/components/maal/home/format";
import { dismissCard, useCardDismissed } from "@/components/maal/home/prefs";
import { removeHolding } from "@/components/maal/invest/api";
import { ConfirmDialog } from "@/components/maal/settings/ui";
import { nameList } from "../../../../../shared/bank-connections.mjs";
import { ACCOUNTS_CHANGED_EVENT } from "./api";
import {
  disconnectShares, getShareAccounts, goToBroker, type Broker, type ConnectedBroker, type ShareAccounts, type SharesDuplicate, type SharesOutcome,
} from "./shareAccounts";

const POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Eye, title: "Read-only", text: "Your holdings, what you paid and your cash. We can’t trade or move money." },
  { icon: KeyRound, title: "You sign in with SnapTrade", text: "It connects to your broker and keeps your login, encrypted. We never see it." },
  { icon: Unplug, title: "Stop at any time", text: "Disconnect in Accounts, and we and SnapTrade delete it all." },
];
const changed = () => window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
const accountCount = (n: number) => `${n} ${n === 1 ? "account" : "accounts"}`;

/** Add account › Connect investment accounts: what is shared, then the broker to sign in to. */
export function BrokerStep({ brokers, search, onSearch, onWarn, onManual }: {
  brokers: Broker[]; search?: string; onSearch: () => void; onWarn: (broker: Broker) => void; onManual: () => void;
}) {
  const [leaving, setLeaving] = useState<string | null>(null);
  const [query, setQuery] = useState(search ?? "");
  const all = search !== undefined;
  const featured = brokers.filter((b) => b.featured);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return brokers.filter((b) => b.name.toLowerCase().includes(q));
  }, [brokers, query]);
  // Coming back with the browser's Back button can restore this page as it was left.
  useEffect(() => {
    const reset = () => setLeaving(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const pick = (b: Broker) => {
    if (b.caution) return onWarn(b);
    setLeaving(b.id);
    goToBroker(b.id);
  };
  const list = (items: Broker[]) => items.map((b) => (
    <button key={b.id} type="button" role="listitem" className="ac-option" disabled={leaving !== null} onClick={() => pick(b)}>
      <InstitutionLogo name={b.name} size={36} />
      <span className="ac-option-title">{leaving === b.id ? `Opening ${b.name}…` : b.name}</span>
      <ChevronRight aria-hidden />
    </button>
  ));
  if (all) {
    return (
      <div className="ac-connect">
        <label className="ac-search">
          <Search aria-hidden />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search brokers and exchanges" aria-label="Search brokers and exchanges" />
        </label>
        <p className="ac-note">Some brokers don’t allow sharing your login. Check yours first.</p>
        <div className="ac-options" role="list" aria-label="Brokers and exchanges">{list(shown)}</div>
        {!shown.length && <p className="ac-note" role="status">No matches. You can still add your shares by hand.</p>}
        <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onManual}>Add shares by hand instead</button>
      </div>
    );
  }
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
      <p className="ac-section-label" id="ac-brokers">Choose your broker</p>
      <div className="ac-options" role="list" aria-labelledby="ac-brokers">
        {list(featured)}
        {brokers.length > featured.length && (
          <button type="button" role="listitem" className="ac-option" disabled={leaving !== null} onClick={onSearch}>
            <span className="ac-lead-icon"><Plus aria-hidden /></span>
            <span className="ac-option-title">Another broker or crypto exchange</span>
            <ChevronRight aria-hidden />
          </button>
        )}
      </div>
      <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onManual}>Add shares by hand instead</button>
    </div>
  );
}

/** Before a broker whose terms forbid sharing the login SnapTrade needs. */
export function BrokerWarning({ broker, onManual }: { broker: Broker; onManual: () => void }) {
  return (
    <div className="ac-soon">
      <span className="ac-lead-icon ac-lead-icon--lg"><TriangleAlert aria-hidden /></span>
      <h3 className="ac-soon-title">{broker.name} says not to share your password</h3>
      <p className="ac-soon-text">SnapTrade needs your {broker.name} password, and {broker.name}’s terms say not to give it to anyone. {broker.name} could block your account, or refuse to cover money lost to fraud.</p>
      <button type="button" className="ac-btn ac-btn--block" onClick={onManual}>Add shares by hand instead</button>
      <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => goToBroker(broker.id, true)}>I understand, connect {broker.name}</button>
    </div>
  );
}

const POLL_MS = 4000;
const POLL_LIMIT = 45; // three minutes

const RESULT_COPY: Record<Exclude<SharesOutcome, "connected">, { title: string; text: string }> = {
  cancelled: { title: "Nothing was connected", text: "You left before you finished, so nothing was shared." },
  unavailable: { title: "That broker isn’t available right now", text: "Try again later, or add your shares by hand." },
  limit: { title: "You’ve connected the most brokers we allow", text: "Disconnect in Accounts first, then connect the ones you use." },
  error: { title: "We couldn’t connect your broker", text: "Something went wrong on the way. Please try again." },
};

/** The step people land on when they come back from their broker. */
export function SharesResult({ outcome, onRetry, onManual, onDone }: {
  outcome: SharesOutcome; onRetry: () => void; onManual: () => void; onDone: () => void;
}) {
  const [shares, setShares] = useState<ShareAccounts | null>(null);
  const [polls, setPolls] = useState(0);
  const connection = shares?.connection ?? null;
  const waiting = outcome === "connected" && (!connection || connection.state === "importing");
  const slow = polls >= POLL_LIMIT;

  useEffect(() => {
    if (!waiting || slow) return;
    let live = true;
    const t = setTimeout(() => {
      getShareAccounts().then((s) => {
        if (!live) return;
        setShares(s);
        if (s.connection && s.connection.state !== "importing") changed();
      }).catch(() => {}).finally(() => { if (live) setPolls((n) => n + 1); });
    }, polls === 0 ? 0 : POLL_MS);
    return () => { live = false; clearTimeout(t); };
  }, [waiting, slow, polls]);

  if (outcome !== "connected") {
    const copy = RESULT_COPY[outcome];
    return (
      <div className="ac-soon" role="status">
        <span className="ac-lead-icon ac-lead-icon--lg">{outcome === "cancelled" ? <ChartLine aria-hidden /> : <CircleAlert aria-hidden />}</span>
        <h3 className="ac-soon-title">{copy.title}</h3>
        <p className="ac-soon-text">{copy.text}</p>
        {outcome === "limit"
          ? <button type="button" className="ac-btn ac-btn--block" onClick={onDone}>Go to Accounts</button>
          : <button type="button" className="ac-btn ac-btn--block" onClick={onRetry}>Try again</button>}
        <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onManual}>Add shares by hand instead</button>
      </div>
    );
  }
  if (waiting) {
    return (
      <div className="ac-soon" role="status">
        <span className="ac-lead-icon ac-lead-icon--lg"><LoaderCircle className={slow ? undefined : "ac-spin"} aria-hidden /></span>
        <h3 className="ac-soon-title">{slow ? "This is taking longer than usual" : "Bringing in your shares"}</h3>
        <p className="ac-soon-text">{slow ? "Your broker is connected. Your shares will appear when they’re ready." : "This takes a few minutes, and carries on if you close this."}</p>
        <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onDone}>Go to Accounts</button>
      </div>
    );
  }
  const failed = connection?.state !== "connected";
  if (!failed && !connection?.brokers.some((b) => b.accounts > 0)) {
    return (
      <div className="ac-soon" role="status">
        <span className="ac-lead-icon ac-lead-icon--lg"><CircleAlert aria-hidden /></span>
        <h3 className="ac-soon-title">No investments found</h3>
        <p className="ac-soon-text">You’re connected, but there’s no investment account to show. Bank accounts, cards and loans aren’t read here.</p>
        <button type="button" className="ac-btn ac-btn--block" onClick={onDone}>Go to Accounts</button>
      </div>
    );
  }
  return (
    <div className="ac-soon" role="status">
      <span className="ac-lead-icon ac-lead-icon--lg">{failed ? <CircleAlert aria-hidden /> : <CircleCheck aria-hidden />}</span>
      <h3 className="ac-soon-title">{failed ? "Your shares aren’t here yet" : "Your shares are in"}</h3>
      <p className="ac-soon-text">{failed ? "Your broker is connected, but we couldn’t load your shares. We’ll keep trying." : "They now count in your net worth and your score."}</p>
      {!failed && <BrokerList brokers={connection?.brokers ?? []} />}
      <button type="button" className="ac-btn ac-btn--block" onClick={onDone}>Go to Accounts</button>
    </div>
  );
}

function BrokerList({ brokers, canMend = false }: { brokers: ConnectedBroker[]; canMend?: boolean }) {
  return (
    <ul className="ac-banks">
      {brokers.map((b, i) => (
        <li key={`${b.name}-${i}`}>
          <InstitutionLogo name={b.name} size={32} />
          <span className="ac-option-text">
            <span className="ac-option-title">{b.name}</span>
            <span className="ac-option-sub">{b.stopped ? "Stopped updating" : b.accounts ? accountCount(b.accounts) : "No investment accounts"}</span>
          </span>
          {canMend && b.stopped && b.id && (
            <button type="button" className="ac-btn ac-btn--secondary" onClick={() => goToBroker(b.id as string, true)}>Reconnect</button>
          )}
        </li>
      ))}
    </ul>
  );
}

const STATE_TEXT = { connected: "", importing: "Bringing in your latest shares", delayed: "The last update didn’t work. We’ll try again." } as const;

/** Beside the accounts: which brokers are connected, and how to mend, add or stop. */
export function ShareAccountsCard({ shares, onAdd }: { shares: ShareAccounts | null; onAdd: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const connection = shares?.connection;
  if (!shares || !connection) return null;
  const names = [...new Set(connection.brokers.map((b) => b.name))];
  // SnapTrade deletes a member as a whole, so disconnecting is all or nothing.
  const action = names.length > 1 ? "Disconnect all brokers" : "Disconnect";
  const disconnect = async () => {
    setBusy(true);
    try {
      await disconnectShares();
      setConfirm(false);
      changed();
      toast.success("Disconnected", { description: "The shares and cash from your broker are gone from HelloMaal." });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t disconnect your share accounts. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <HomeCard label="Connected brokers" labelId="ac-brokers-label" icon={ChartLine} fold={{ id: "accounts.brokers", short: "Brokers", open: true }}>
      <BrokerList brokers={connection.brokers} canMend={shares.available} />
      <p className="ac-foot" role="status">
        {STATE_TEXT[connection.state] || updatedLabel(connection.updated_at)}
      </p>
      {connection.left_out > 0 && (
        <p className="ac-foot">{connection.left_out} {connection.left_out === 1 ? "holding isn’t" : "holdings aren’t"} counted. We can’t value options, futures or anything without a price.</p>
      )}
      {connection.other_accounts > 0 && (
        <p className="ac-foot">{connection.other_accounts} other {connection.other_accounts === 1 ? "account isn’t" : "accounts aren’t"} counted. We only read investment accounts here.</p>
      )}
      <div className="ac-bank-actions">
        {shares.available && <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={onAdd}>Connect another broker</button>}
        <button type="button" className="ac-btn ac-btn--danger ac-btn--block" onClick={() => setConfirm(true)}>{action}</button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Disconnect ${names.length > 1 ? "all your brokers" : names[0] || "your broker"}?`}
        description={`HelloMaal and SnapTrade delete the shares and cash from ${nameList(names) || "your broker"}, and SnapTrade deletes your login. Your past net worth totals and shares you added by hand stay. You can’t undo this.`}
        actions={<>
          <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="st-btn st-btn--danger-solid" disabled={busy} onClick={() => void disconnect()}>{busy ? "Disconnecting…" : action}</button>
        </>} />
    </HomeCard>
  );
}

function SharesDuplicateNotice({ holding }: { holding: SharesDuplicate }) {
  const ticker = holding.symbol.replace(/\.AX$/, "");
  const key = `duplicate.holding.${holding.id}`;
  const dismissed = useCardDismissed(key);
  const [busy, setBusy] = useState(false);
  if (dismissed) return null;
  const remove = async () => {
    setBusy(true);
    try {
      await removeHolding(holding.id);
      changed();
      toast.success(`The ${ticker} you added by hand is removed`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t remove this holding.");
      setBusy(false);
    }
  };
  return (
    <section className="mh-card ac-notice" aria-label={`${ticker} may count twice`}>
      <span className="ac-tile" aria-hidden><Copy /></span>
      <span className="ac-option-text">
        <strong>Is {ticker} counted twice?</strong>
        <span>You added <span className="mh-amount">{aud(holding.value)}</span> by hand, and {holding.broker} shares it too.</span>
      </span>
      <span className="ac-notice-actions">
        <button type="button" className="ac-btn ac-btn--secondary" onClick={() => dismissCard(key)}>Keep both</button>
        <button type="button" className="ac-btn ac-btn--secondary" disabled={busy} onClick={() => void remove()}>{busy ? "Removing…" : "Remove mine"}</button>
      </span>
    </section>
  );
}

/** Shares added by hand that a connected broker now shares as well. */
export function SharesDuplicates({ shares }: { shares: ShareAccounts | null }) {
  return <>{(shares?.duplicates ?? []).map((d) => <SharesDuplicateNotice key={d.id} holding={d} />)}</>;
}
