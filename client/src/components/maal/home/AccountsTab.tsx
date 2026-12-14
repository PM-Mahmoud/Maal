import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChartLine, ChevronDown, ChevronRight, EyeOff, HandCoins, House, Landmark, Package, Sprout, Wallet } from "lucide-react";
import type { Snapshot } from "@/lib/snapshots";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { groupAccounts, whereItSits, type AccountGroup, type HomeAccount } from "../../../../../shared/home-accounts.mjs";
import { NetWorthCard, type AccountsView } from "./NetWorthCard";
import { HomeCard } from "./HomeCard";
import { aud, updatedLabel } from "./format";

const KIND_ICON = { cash: Wallet, super: Sprout, investment: ChartLine, property: House, other: Package, debt: HandCoins, institution: Landmark } as const;
const KIND_PATH: Record<string, string> = {
  cash: "/app/wealth/cash", super: "/app/wealth/super", investment: "/app/wealth/investments",
  property: "/app/wealth/property", other: "/app/wealth/other", debt: "/app/wealth/liabilities",
};
const SUBTYPE: Record<string, string> = {
  transaction: "Transaction", savings: "Savings", offset: "Offset", term_deposit: "Term deposit",
  etf: "ETF", share: "Shares", shares: "Shares", crypto: "Crypto", managed_fund: "Managed fund",
  hecs: "Study loan", help: "Study loan", credit_card: "Credit card", personal_loan: "Personal loan", car_loan: "Car loan",
};
const KIND_SUB: Record<string, string> = {
  cash: "Bank account", super: "Super fund", investment: "Investment", property: "Property", other: "Other asset", debt: "Debt",
};
const subLabel = (a: HomeAccount) => (a.subtype && SUBTYPE[a.subtype]) || KIND_SUB[a.kind] || "Account";
const signed = (v: number) => `${v < 0 ? "−" : ""}${aud(Math.abs(v))}`;
const manual = (a: HomeAccount) => !a.source || a.source === "manual";

function GroupCard({ group, hidden = false }: { group: AccountGroup | { key: string; kind: string; name: string; accounts: HomeAccount[]; total: number }; hidden?: boolean }) {
  const [open, setOpen] = useState(true);
  const Icon = hidden ? EyeOff : KIND_ICON[group.kind as keyof typeof KIND_ICON] ?? Landmark;
  const n = group.accounts.length;
  const added = group.accounts.every(manual) ? "Added manually" : "Imported";
  const bodyId = `hp-grp-${group.key.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <section className="mh-card" aria-label={group.name}>
      <button type="button" className="hp-group-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((o) => !o)}>
        {!hidden && group.kind === "institution"
          ? <InstitutionLogo name={group.name} size={36} />
          : <span className="hp-group-icon"><Icon aria-hidden strokeWidth={1.75} /></span>}
        <span className="hp-stack" style={{ minWidth: 0 }}>
          <span className="hp-acc-name">{group.name}</span>
          <span className="hp-acc-sub">{n} {n === 1 ? "account" : "accounts"}{hidden ? "" : ` · ${added}`}</span>
        </span>
        <span className="hp-acc-val"><span className="hp-acc-amt mh-amount">{signed(group.total)}</span></span>
        <ChevronDown aria-hidden />
      </button>
      {open && (
        <div id={bodyId}>
          {group.accounts.map((a) => (
            <Link key={a.id} to={KIND_PATH[a.kind] ?? "/app/assets"} className="hp-acc-row">
              {!hidden && <span className="hp-acc-indent" aria-hidden />}
              <span className="hp-stack" style={{ minWidth: 0 }}>
                <span className="hp-acc-name">{a.name}</span>
                <span className="hp-acc-sub">{subLabel(a)}</span>
              </span>
              <span className="hp-acc-val" data-neg={a.balance < 0 || undefined}>
                <span className="hp-acc-amt mh-amount" style={{ display: "block" }}>{signed(a.balance)}</span>
                <span className="hp-acc-sub" style={{ display: "block" }}>{updatedLabel(a.updatedAt)}</span>
              </span>
              <ChevronRight aria-hidden />
            </Link>
          ))}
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
    <HomeCard label="Where it sits" labelId="hp-sits-label">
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

/** Home › Accounts (Figma 112:392): net worth card, accounts grouped, Where it sits. */
export function AccountsTab({ accounts, hiddenAccounts, snapshots, loading, error, onRefresh }: {
  accounts: HomeAccount[];
  hiddenAccounts: HomeAccount[];
  snapshots: Snapshot[];
  loading: boolean;
  error?: boolean;
  onRefresh: () => void;
}) {
  const [view, setView] = useState<AccountsView>("institution");
  const groups = useMemo(() => groupAccounts(accounts, view), [accounts, view]);
  const hiddenTotal = hiddenAccounts.reduce((s, a) => s + a.balance, 0);
  return (
    <>
      <div className="hp-grid" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
        <NetWorthCard variant="accounts" view={view} onViewChange={setView}
          accounts={accounts} snapshots={snapshots} loading={loading} error={error} onRefresh={onRefresh} />
      </div>
      <div className="hp-acc-grid">
        <div className="hp-acc-list">
          {loading && !accounts.length ? (
            [0, 1, 2].map((k) => <div key={k} className="mh-skel" style={{ height: 120, borderRadius: 16 }} />)
          ) : !accounts.length && !hiddenAccounts.length ? (
            <section className="mh-card"><div className="mh-card-body hp-empty">
              <p className="hp-title">No accounts yet</p>
              <p>Add your bank accounts, super, investments and debts by hand. Read-only bank connections are coming soon.</p>
              <Link to="/app/accounts/connect" className="hp-btn">Add account</Link>
            </div></section>
          ) : (
            <>
              {groups.map((g) => <GroupCard key={g.key} group={g} />)}
              {hiddenAccounts.length > 0 && (
                <GroupCard hidden group={{ key: "hidden", kind: "hidden", name: "Hidden from net worth", accounts: hiddenAccounts, total: hiddenTotal }} />
              )}
            </>
          )}
        </div>
        <WhereItSitsCard accounts={accounts} />
      </div>
    </>
  );
}
