import { useEffect, useMemo, useState } from "react";
import { PanelLayout } from "@/components/maal/app/SidePanel";
import { Link } from "@tanstack/react-router";
import {
  Archive, ChartLine, ChevronDown, ChevronRight, HandCoins, House, Landmark, Package, ShieldCheck, Sprout, Wallet, ChartPie } from "lucide-react";
import type { Snapshot } from "@/lib/snapshots";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { BenefitItem } from "@/components/maal/spending/ui";
import { TYPED_EDIT, groupAccounts, isTyped, whereItSits, type AccountGroup, type HomeAccount } from "../../../../../shared/home-accounts.mjs";
import {
  accountParam, accountTypeLabel, closedOnLabel, isManual, ownerLabel, splitClosedAccounts,
} from "../../../../../shared/account-detail.mjs";
import { ACCOUNTS_CHANGED_EVENT, getClosures, type AccountClosure } from "@/components/maal/accounts/api";
import { BankConnectionsCard, BankNotice, DuplicateNotices } from "@/components/maal/accounts/BankConnections";
import { useBankFeeds } from "@/components/maal/accounts/bankFeeds";
import { NetWorthCard, type AccountsView } from "./NetWorthCard";
import { HomeCard } from "./HomeCard";
import { aud, audCompact, updatedLabel } from "./format";
import { setAccountsView, useAccountsView } from "./prefs";
import "@/components/maal/spending/spending.css";
import "@/components/maal/accounts/accounts.css";

const KIND_ICON = { cash: Wallet, super: Sprout, investment: ChartLine, property: House, other: Package, debt: HandCoins, institution: Landmark } as const;
const signed = (v: number) => `${v < 0 ? "−" : ""}${aud(Math.abs(v))}`;

/** Where an account row goes: its own page (Figma 152:888); equity grants open Equity and typed amounts open where they were typed. */
function rowLink(a: HomeAccount): { to: string; params?: Record<string, string>; search?: Record<string, string> } {
  if (isTyped(a)) {
    const edit = TYPED_EDIT[a.id];
    return { to: "/app/financial-health", search: edit ? { edit } : { view: "profile" } };
  }
  if (a.id.startsWith("equity:")) return { to: "/app/equity" };
  return { to: "/app/accounts/$accountId", params: { accountId: accountParam(a.id) } };
}

/** Logo for banks, a line icon for everything else. */
function RowLead({ a }: { a: HomeAccount }) {
  if (a.institution && (a.kind === "cash" || (a.kind === "debt" && a.subtype === "credit_card"))) {
    return <InstitutionLogo name={a.institution} size={32} />;
  }
  const Icon = KIND_ICON[a.kind as keyof typeof KIND_ICON] ?? Landmark;
  return <span className="ac-tile" aria-hidden><Icon /></span>;
}

function AccountRow({ a, hidden, closedOn }: { a: HomeAccount; hidden: boolean; closedOn?: string }) {
  const owner = a.owner === "shared" || a.owner === "partner" ? ownerLabel(a.owner) : null;
  const sub = [a.kind === "investment" && a.subtype === "etf" ? "ETFs and shares" : accountTypeLabel(a), owner].filter((x) => x && x !== a.name).join(" · ");
  const status = closedOn ? `Closed ${closedOnLabel(closedOn)}` : isTyped(a) ? "From Financial health" : isManual(a) ? "Manual" : updatedLabel(a.updatedAt);
  return (
    <Link {...rowLink(a)} className="hp-acc-row ac-row">
      <RowLead a={a} />
      <span className="hp-stack" style={{ minWidth: 0 }}>
        <span className="hp-acc-name ac-row-name">
          <span className={`ac-status${hidden ? " ac-status--off" : ""}`} aria-hidden />
          <span>{a.name}</span>
          <span className="sr-only">{closedOn ? " (closed)" : hidden ? " (hidden from net worth)" : ""}</span>
        </span>
        {sub && <span className="hp-acc-sub">{sub}</span>}
      </span>
      {a.kind === "investment" && a.returnPct != null && (
        <span className="ac-pill" data-tone={a.returnPct < 0 ? "bad" : "good"}>
          {a.returnPct > 0 ? "+" : a.returnPct < 0 ? "−" : ""}{Math.abs(a.returnPct).toFixed(1)}%
          <span className="sr-only"> return since purchase</span>
        </span>
      )}
      <span className="hp-acc-val" data-neg={a.balance < 0 || undefined}>
        <span className="hp-acc-amt mh-amount" style={{ display: "block" }}>{signed(a.balance)}</span>
        <span className="hp-acc-sub" style={{ display: "block" }}>{status}</span>
      </span>
      <ChevronRight aria-hidden />
    </Link>
  );
}

type GroupLike = AccountGroup | { key: string; kind: string; name: string; accounts: HomeAccount[]; total: number };

function GroupCard({ group, hidden = false, closedOn, startOpen = true }: {
  group: GroupLike; hidden?: boolean; closedOn?: Record<string, string>; startOpen?: boolean;
}) {
  const [open, setOpen] = useState(startOpen);
  const bodyId = `ac-grp-${group.key.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <section className="mh-card ac-group" aria-label={group.name}>
      <button type="button" className="ac-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
        {group.kind === "institution"
          ? <InstitutionLogo name={group.name} size={24} />
          : group.kind === "closed" ? <Archive className="ac-group-icon" aria-hidden />
          : !hidden && <span className={`ac-sq ac-sq--${group.kind}`} aria-hidden />}
        <span className="ac-group-name">{group.name}</span>
        {group.kind === "closed"
          ? <span className="ac-group-total ac-group-note">Not in net worth</span>
          : <span className="ac-group-total mh-amount" data-neg={group.total < 0 || undefined}>{signed(group.total)}</span>}
        <ChevronDown aria-hidden />
      </button>
      {open && (
        <div id={bodyId}>
          {group.accounts.map((a) => <AccountRow key={a.id} a={a} hidden={hidden} closedOn={closedOn?.[a.id]} />)}
        </div>
      )}
    </section>
  );
}

/** Where it sits (Figma 112:392): assets by category and debts by account. */
export function WhereItSitsCard({ accounts }: { accounts: HomeAccount[] }) {
  const w = useMemo(() => whereItSits(accounts), [accounts]);
  const shades = [1, 0.6, 0.3, 0.15];
  return (
    <HomeCard label="Where it sits" labelId="hp-sits-label" icon={ChartPie}
      fold={{ id: "accounts.sits", short: "Assets", figure: audCompact(w.assetsTotal), open: true }}>
      <div className="hp-stack hp-gap14">
        <div className="hp-row hp-strong"><span>Assets</span><span className="hp-spacer" /><span className="mh-amount">{aud(w.assetsTotal)}</span></div>
        {w.assets.length > 0 ? (
          <>
            <div className="hp-sits-bar" aria-hidden>
              {w.assets.map((a, i) => <span key={a.key} style={{ flex: Math.max(a.pct, 1), opacity: shades[i] ?? 0.15 }} />)}
            </div>
            {w.assets.map((a, i) => (
              <div key={a.key} className="hp-legend">
                <span className="sq" style={{ opacity: shades[i] ?? 0.15 }} aria-hidden />
                <span>{a.label}</span><span className="hp-spacer" />
                <span className="mh-amount">{aud(a.value)}</span><span className="hp-muted" style={{ minWidth: 34, textAlign: "right" }}>{a.pct}%</span>
              </div>
            ))}
          </>
        ) : <p className="hp-small hp-muted m-0">No assets added yet.</p>}
        <div className="hp-rule" />
        <div className="hp-row hp-strong"><span>Debts</span><span className="hp-spacer" /><span className="mh-amount">{aud(w.debtsTotal)}</span></div>
        {w.debts.length > 0 ? (
          <>
            <div className="hp-sits-bar hp-sits-bar--debt" aria-hidden>
              {w.debts.map((d) => <span key={d.key} style={{ flex: Math.max(d.pct, 1) }} />)}
            </div>
            {w.debts.map((d) => (
              <div key={d.key} className="hp-legend">
                <span className="sq sq--debt" aria-hidden />
                <span>{d.label}</span><span className="hp-spacer" />
                <span className="mh-amount">{aud(d.value)}</span><span className="hp-muted" style={{ minWidth: 34, textAlign: "right" }}>{d.pct}%</span>
              </div>
            ))}
          </>
        ) : <p className="hp-small hp-muted m-0">No debts added.</p>}
      </div>
    </HomeCard>
  );
}

/** Locked (no accounts yet), Figma 152:1286 / mobile 554:151151. */
function AccountsLocked({ canConnectBank }: { canConnectBank: boolean }) {
  return (
    <div className="sp sp-locked ac-locked">
      <section className="sp-hero" aria-labelledby="ac-hero-title">
        <h2 id="ac-hero-title" className="sp-hero-title"><em>See</em> what you own and owe</h2>
        <p className="sp-hero-text">Bring your bank accounts, super, investments and debts together for your net worth in one place.</p>
        <div className="sp-hero-actions">
          <Link to="/app/accounts/connect" className="sp-btn sp-btn--light">Add your accounts</Link>
        </div>
        <div className="sp-hero-preview" aria-hidden>
          {[88, 64, 50].map((w) => (
            <span key={w} className="ac-hp-row"><i className="ac-hp-dot" /><i className="ac-hp-line"><b style={{ width: `${w}%` }} /></i><i className="ac-hp-amt" /></span>
          ))}
        </div>
        <p className="sp-hero-note">
          {canConnectBank ? "Connect your bank, add accounts by hand or upload a bank statement." : "Connect manually or upload a bank statement. Automated, read-only Open Banking is coming soon."}
        </p>
      </section>
      <section className="mh-card sp-benefits" aria-labelledby="ac-benefits-h">
        <h2 id="ac-benefits-h" className="sp-eyebrow">Benefits</h2>
        <div className="sp-benefits-grid">
          <BenefitItem icon={ChartLine} title="Your net worth, live" text="Assets minus debts, updated as your balances change." />
          <BenefitItem icon={Landmark} title="Grouped by bank" text="See every account by institution or by type." />
          <BenefitItem icon={ShieldCheck} title="Private and secure" text={canConnectBank ? "HelloMaal never moves your money, and bank connections are read-only." : "HelloMaal never moves your money. Open Banking, when it arrives, will be read-only."} />
        </div>
      </section>
    </div>
  );
}

/** Home › Accounts (Figma page 22, 155:1847 by type; by institution 112:392). */
export function AccountsTab({ accounts, hiddenAccounts, snapshots, loading, error, onRefresh, who }: {
  accounts: HomeAccount[];
  /** Set when an account is the partner's own: whose money the list shows. */
  who?: "me" | "both";
  hiddenAccounts: HomeAccount[];
  snapshots: Snapshot[];
  loading: boolean;
  error?: boolean;
  onRefresh: () => void;
}) {
  const view = useAccountsView();
  const groups = useMemo(() => groupAccounts(accounts, view), [accounts, view]);
  // HEL-313: closed accounts get their own collapsed group, apart from "hidden".
  const [closures, setClosures] = useState<AccountClosure[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => getClosures().then((c) => { if (live) setClosures(c); }).catch(() => { if (live) setClosures([]); });
    void load();
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, load);
    return () => { live = false; window.removeEventListener(ACCOUNTS_CHANGED_EVENT, load); };
  }, []);
  const split = useMemo(() => splitClosedAccounts(hiddenAccounts, closures), [hiddenAccounts, closures]);
  const onlyHidden = split.hidden;
  const closedAccounts = split.closed.map((c) => c.account);
  const closedOn = useMemo(() => Object.fromEntries(split.closed.map((c) => [c.account.id, c.closedOn])), [split]);
  const hiddenTotal = onlyHidden.reduce((s, a) => s + a.balance, 0);
  const empty = !loading && !error && !accounts.length && !hiddenAccounts.length;
  const feeds = useBankFeeds();
  if (empty && !feeds?.connection) return <AccountsLocked canConnectBank={!!feeds?.available} />;
  return (
    <PanelLayout className="hp-over" label="Where it sits and banks" panel={(
      <>
        {/* Balances still loading, or none could be read: never show $0 as if it were the member's. */}
        {(accounts.length > 0 || (!loading && !error)) ? <WhereItSitsCard accounts={accounts} />
          : loading ? <div className="mh-skel" style={{ height: 220, borderRadius: 20 }} aria-label="Loading where it sits" /> : null}
        <BankConnectionsCard feeds={feeds} />
      </>
    )}>
      <div className="hp-stack" style={{ gap: 40 }}>
        <BankNotice feeds={feeds} />
        <NetWorthCard variant="accounts" view={view} onViewChange={(v: AccountsView) => setAccountsView(v)}
          accounts={accounts} who={who} snapshots={snapshots} loading={loading} error={error} onRefresh={onRefresh} />
        <DuplicateNotices feeds={feeds} accounts={accounts} />
      </div>
      <div className="hp-acc-list">
          {loading && !accounts.length ? (
            [0, 1, 2].map((k) => <div key={k} className="mh-skel" style={{ height: 120, borderRadius: 16 }} />)
          ) : (
            <>
              {groups.map((g) => <GroupCard key={g.key} group={g} />)}
              {onlyHidden.length > 0 && (
                <GroupCard hidden group={{ key: "hidden", kind: "hidden", name: "Hidden from net worth", accounts: onlyHidden, total: hiddenTotal }} />
              )}
              {closedAccounts.length > 0 && (
                <GroupCard hidden startOpen={false} closedOn={closedOn}
                  group={{ key: "closed", kind: "closed", name: `Closed accounts (${closedAccounts.length})`, accounts: closedAccounts, total: 0 }} />
              )}
            </>
          )}
        </div>
    </PanelLayout>
  );
}
