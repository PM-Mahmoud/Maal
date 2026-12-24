import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import {
  Archive, ArchiveRestore, ChartLine, ChevronLeft, EyeOff, HandCoins, House, Landmark, MoreVertical, Package, Pencil, Sparkles,
  Sprout, Trash2, TrendingDown, TrendingUp, Wallet,
} from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { ConfirmDialog } from "@/components/maal/settings/ui";
import { getSettingsProfile } from "@/components/maal/settings/api";
import { Switch, useAskHelloMaal } from "@/components/maal/spending/ui";
import { AreaChart } from "@/components/maal/home/AreaChart";
import { aud, audCents, rangePhrase, signedCents, signedWhole, updatedLabel } from "@/components/maal/home/format";
import { iconForGroup } from "@/components/maal/spending/overview/categoryIcons";
import { catVars } from "@/components/maal/spending/categoryColour";
import { setPageTitleOverride } from "@/components/maal/nav/sections";
import { buildHomeAccounts, changeTone, type HomeAccount, type HomeRange } from "../../../../../shared/home-accounts.mjs";
import {
  accountSubtitle, accountTypeLabel, balanceChange, closedOnLabel, closureFor, isManual, ownerLabel, parseAccountParam,
  spendingKey,
} from "../../../../../shared/account-detail.mjs";
import { debtKind } from "../../../../../shared/debt-kind.mjs";
import {
  ACCOUNT_DETAILS, ACCOUNTS_CHANGED_EVENT, closeAccount, deleteAccountRow, getClosures, reopenAccount, type AccountClosure, getAccountHistory, getAccountRow, getAccountTransactions,
  getSpendingExclusions, setPreference, setSpendingInclusion, type AccountRow, type AccountTxn, type SeriesPoint,
} from "./api";
import { EditAccountDrawer } from "./EditAccountDrawer";
import { HecsCard } from "./HecsCard";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "@/components/maal/spending/category-colour.css";
import "./accounts.css";

const RANGES: HomeRange[] = ["1M", "3M", "6M", "1Y", "ALL"];
const RANGE_LABEL: Record<string, string> = { "1M": "1M", "3M": "3M", "6M": "6M", "1Y": "1Y", ALL: "All" };
const KIND_ICON = { cash: Wallet, super: Sprout, investment: ChartLine, property: House, other: Package, debt: HandCoins } as const;
const ROWS_KEY: Record<string, string> = {
  cash: "cash", investment: "investments", super: "super", property: "properties", debt: "debts", other: "other",
};

function longDate(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
}
function stamp(iso?: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).toLowerCase();
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return `${same ? "Today" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}

/** Accounts › one account (Figma 152:888, mobile 554:150661). Route /app/accounts/$accountId. */
export function AccountDetailPage({ param }: { param: string }) {
  const parsed = useMemo(() => parseAccountParam(param), [param]);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const ask = useAskHelloMaal();
  const [row, setRow] = useState<AccountRow | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const [names, setNames] = useState<{ me: string; partner: string; meFull: string; partnerFull: string } | null>(null);
  const [history, setHistory] = useState<SeriesPoint[] | null>(null);
  const [range, setRange] = useState<HomeRange>("3M");
  const [txns, setTxns] = useState<AccountTxn[] | null>(null);
  const [excluded, setExcluded] = useState<string[] | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closures, setClosures] = useState<AccountClosure[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!parsed) { setState("missing"); return; }
    setState("loading");
    try {
      const r = await getAccountRow(parsed.table, parsed.rowId);
      if (!r) { setState("missing"); return; }
      setRow(r);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [parsed]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    getSettingsProfile().then((p) => {
      const meFull = p.display_name || "You";
      const partnerFull = p.partner?.name || "Partner";
      setNames({ me: meFull.split(" ")[0], partner: partnerFull.split(" ")[0], meFull, partnerFull });
    }).catch(() => setNames({ me: "You", partner: "Partner", meFull: "You", partnerFull: "Partner" }));
    getSpendingExclusions().then(setExcluded).catch(() => setExcluded([]));
    getClosures().then(setClosures).catch(() => setClosures([]));
  }, []);

  const account: HomeAccount | null = useMemo(() => {
    if (!row || !parsed) return null;
    const rows = { [ROWS_KEY[parsed.kind]]: [row] };
    return buildHomeAccounts(rows)[0] ?? buildHomeAccounts(rows, { hidden: true })[0] ?? null;
  }, [row, parsed]);

  // Name the page in the desktop top bar.
  useEffect(() => {
    if (!account) return;
    setPageTitleOverride(pathname, account.name);
    return () => setPageTitleOverride(pathname, null);
  }, [account, pathname]);

  const historyKey = account?.historyKey;
  useEffect(() => {
    if (!historyKey) return;
    let live = true;
    getAccountHistory(historyKey).then((h) => { if (live) setHistory(h); }).catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, [historyKey]);

  const txnKey = spendingKey(account);
  useEffect(() => {
    if (!txnKey) { setTxns(null); return; }
    let live = true;
    getAccountTransactions(txnKey).then((t) => { if (live) setTxns(t.slice(0, 5)); }).catch(() => { if (live) setTxns([]); });
    return () => { live = false; };
  }, [txnKey]);

  if (state === "loading") {
    return (
      <div className="mh hp ac"><div className="mh-page">
        <div className="mh-skel" style={{ height: 24, width: 120 }} />
        <div className="ac-detail"><div className="mh-skel" style={{ height: 360, borderRadius: 16 }} /><div className="mh-skel" style={{ height: 360, borderRadius: 16 }} /></div>
      </div></div>
    );
  }
  if (state !== "ready" || !account || !row || !parsed) {
    return (
      <div className="mh hp ac"><div className="mh-page">
        <BackLink />
        <section className="mh-card ac-card"><div className="ac-card-body hp-empty">
          <p className="hp-title">{state === "error" ? "This account couldn’t load" : "Account not found"}</p>
          <p>{state === "error" ? "Check your connection and try again." : "It may have been deleted. Your other accounts are on the Accounts tab."}</p>
          {state === "error"
            ? <button type="button" className="hp-btn" onClick={() => void load()}>Try again</button>
            : <Link to="/app" search={{ tab: "accounts" }} className="hp-btn">Go to Accounts</Link>}
        </div></section>
      </div></div>
    );
  }

  const manual = isManual(account);
  const debt = account.kind === "debt";
  // Debts read as an amount owing; the chart and change follow the amount owed.
  const live = debt ? -account.balance : account.balance;
  const series = (history ?? []).map((p) => ({ date: p.date, value: debt ? -Number(p.value) : Number(p.value) }));
  const { points, change, pct } = balanceChange(series, range, live);
  const tone = changeTone(change, { favourable: debt ? "down" : "up" });
  const Trend = change < 0 ? TrendingDown : TrendingUp;
  const Icon = KIND_ICON[account.kind] ?? Landmark;
  const included = row.include_in_net_worth !== false;
  // HEL-313: a closed account stays out of net worth until it is reopened.
  const closure = closureFor(account, closures);
  const closable = closures !== null && !closure;
  const inSpending = txnKey ? !(excluded ?? []).includes(txnKey) : null;
  const ownerText = ownerLabel(account.owner, names ? { me: names.meFull, partner: names.partnerFull } : undefined);
  const detailLabel = ACCOUNT_DETAILS.find((d) => d.value === row.account_detail)?.label;
  const isHecs = debt && debtKind({ kind: row.kind, label: row.label }) === "hecs";

  const saveName = async (value: string) => {
    const name = value.replace(/\s+/g, " ").trim();
    if (!name || name === account.name) return;
    try {
      const updated = await setPreference(parsed.table, parsed.rowId, { display_name: name });
      setRow((r) => ({ ...r, ...updated }));
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      toast.success("Name saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t save that.");
    }
  };
  const toggleNetWorth = async (on: boolean) => {
    setRow((r) => ({ ...r, include_in_net_worth: on }));
    try {
      await setPreference(parsed.table, parsed.rowId, { include_in_net_worth: on });
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
    } catch (e) {
      setRow((r) => ({ ...r, include_in_net_worth: !on }));
      toast.error(e instanceof Error ? e.message : "We couldn’t update this account.");
    }
  };
  const toggleSpending = async (on: boolean) => {
    if (!txnKey) return;
    const prev = excluded;
    setExcluded((x) => (on ? (x ?? []).filter((k) => k !== txnKey) : [...(x ?? []), txnKey]));
    try {
      setExcluded(await setSpendingInclusion(txnKey, on));
    } catch (e) {
      setExcluded(prev);
      toast.error(e instanceof Error ? e.message : "We couldn’t update this account.");
    }
  };
  const markClosed = async () => {
    setBusy(true);
    try {
      const c = await closeAccount(parsed.table, parsed.rowId);
      setClosures((list) => [...(list ?? []).filter((x) => x.account_key !== c.account_key), c]);
      setRow((r) => ({ ...r, include_in_net_worth: false }));
      setConfirmClose(false);
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      toast.success("Account closed", { description: `${account.name} no longer counts in your net worth. Its history stays.` });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t close this account.");
    } finally {
      setBusy(false);
    }
  };
  const reopen = async () => {
    if (!closure) return;
    setBusy(true);
    try {
      const r = await reopenAccount(parsed.table, parsed.rowId);
      setClosures((list) => (list ?? []).filter((x) => x.account_key !== closure.account_key));
      setRow((prev) => ({ ...prev, include_in_net_worth: r.include_in_net_worth }));
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      toast.success("Account reopened", {
        description: r.include_in_net_worth ? `${account.name} counts in your net worth again.` : `${account.name} is open again and still hidden from your net worth.`,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t reopen this account.");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await deleteAccountRow(parsed.table, parsed.rowId);
      window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT));
      toast.success("Account deleted", { description: `${account.name} is no longer in HelloMaal.` });
      navigate({ to: "/app", search: { tab: "accounts" } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn’t delete this account.");
      setBusy(false);
    }
  };

  const details: [string, string][] = [
    ["Type", accountTypeLabel(account) + (detailLabel ? ` · ${detailLabel}` : "")],
    ...(ownerText ? [["Owner", ownerText] as [string, string]] : []),
    ...(account.institution && account.institution !== account.name ? [["Institution", account.institution] as [string, string]] : []),
    ...(account.kind === "investment" && account.returnPct != null ? [["Return since purchase", `${account.returnPct > 0 ? "+" : ""}${account.returnPct}%`] as [string, string]] : []),
    ...(account.kind === "property" && Number(row.mortgage_balance) > 0
      ? [["Value", aud(Number(row.value))], ["Home loan", aud(Number(row.mortgage_balance))]] as [string, string][] : []),
    ...(debt && Number(row.interest_rate) > 0 ? [["Interest rate", `${Number(row.interest_rate)}% a year`] as [string, string]] : []),
    [manual ? "Added" : "Connected", longDate(row.created_at)],
    ["Connection", manual ? "Added manually. You keep the balance up to date." : "Read-only history from an earlier bank connection"],
    ["Last updated", stamp(row.updated_at || row.created_at)],
  ];

  return (
    <div className="mh hp ac">
      <div className="mh-page">
        <BackLink />
        <div className="ac-detail">
          <div className="ac-col">
            <section className="mh-card ac-card" aria-labelledby="ac-acc-name">
              <div className="ac-card-body">
                <div className="ac-balance-head">
                  {account.institution && account.kind !== "property" && account.kind !== "other"
                    ? <InstitutionLogo name={account.institution} size={40} />
                    : <span className="ac-tile ac-tile--lg" aria-hidden><Icon /></span>}
                  <div className="ac-balance-name">
                    <h1 id="ac-acc-name">{account.name}</h1>
                    <p>{accountSubtitle(account, names ?? undefined)}</p>
                  </div>
                  <div className="ac-actions">
                    <button type="button" className="hp-iconbtn ac-spark" aria-label={`Ask HelloMaal about ${account.name}`} title="Ask HelloMaal about this"
                      onClick={() => void ask(`Tell me about my ${account.name} (${accountTypeLabel(account).toLowerCase()}): how has its balance changed and what should I keep an eye on?`)}>
                      <Sparkles aria-hidden />
                    </button>
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger asChild>
                        <button type="button" className="hp-iconbtn" aria-label="Account options"><MoreVertical aria-hidden /></button>
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content align="end" sideOffset={8} className="mh mh-menu hp-menu">
                          {manual && (
                            <DropdownMenu.Item className="mh-menu-item" onSelect={() => setEditOpen(true)}><Pencil aria-hidden /> Edit details</DropdownMenu.Item>
                          )}
                          {!closure && (
                            <DropdownMenu.Item className="mh-menu-item" onSelect={() => void toggleNetWorth(!included)}>
                              <EyeOff aria-hidden /> {included ? "Hide from net worth" : "Show in net worth"}
                            </DropdownMenu.Item>
                          )}
                          {closable && (
                            <DropdownMenu.Item className="mh-menu-item" onSelect={() => setConfirmClose(true)}><Archive aria-hidden /> Mark as closed</DropdownMenu.Item>
                          )}
                          {closure && (
                            <DropdownMenu.Item className="mh-menu-item" disabled={busy} onSelect={() => void reopen()}><ArchiveRestore aria-hidden /> Reopen account</DropdownMenu.Item>
                          )}
                          {manual && (
                            <DropdownMenu.Item className="mh-menu-item ac-menu-danger" onSelect={() => setConfirmDelete(true)}><Trash2 aria-hidden /> Delete account</DropdownMenu.Item>
                          )}
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </div>
                </div>
                <p className="ac-big mh-amount" aria-live="polite">{account.balance < 0 ? "−" : ""}{audCents(Math.abs(live))}</p>
                <p className="hp-change m-0 ac-change" data-tone={points.length > 1 ? tone : "flat"}>
                  {points.length > 1 && (
                    <>
                      <Trend aria-hidden />
                      <span className="mh-amount">{signedWhole(change)}{pct === null ? "" : ` (${Math.abs(pct).toFixed(0)}%)`}</span>
                      <span>{rangePhrase(range)}</span>
                    </>
                  )}
                  <span className="ac-muted-inline">{points.length > 1 ? "· " : ""}{manual ? "Added manually" : updatedLabel(account.updatedAt)}</span>
                </p>
                {closure
                  ? <p className="ac-hidden-note"><Archive aria-hidden /> Closed on {closedOnLabel(closure.closed_on)}. Not counted in your net worth.</p>
                  : !included && <p className="ac-hidden-note"><EyeOff aria-hidden /> Hidden from your net worth</p>}
                <div className="ac-chart">
                  <AreaChart axis={false} grid={false} height={170} label={`${account.name} balance`} points={points}
                    emptyMessage={history === null ? "Loading balance history…" : "HelloMaal records this balance once a day. The graph fills in over the next few days."} />
                </div>
                <div className="hp-ranges" role="group" aria-label="Chart range">
                  {RANGES.map((r) => (
                    <button key={r} type="button" className="hp-range" aria-pressed={range === r} onClick={() => setRange(r)}>{RANGE_LABEL[r]}</button>
                  ))}
                </div>
              </div>
            </section>

            {txnKey && (
              <section className="mh-card ac-card" aria-labelledby="ac-recent">
                <div className="ac-card-head">
                  <h2 id="ac-recent" className="ac-eyebrow">Recent transactions</h2>
                  <Link to="/app/transactions" className="ac-link">See all in Transactions</Link>
                </div>
                <div className="ac-card-body ac-txns">
                  {txns === null ? (
                    [0, 1, 2].map((k) => <div key={k} className="mh-skel" style={{ height: 52 }} />)
                  ) : txns.length === 0 ? (
                    <p className="ac-muted">No transactions for this account yet. Add one from Transactions and choose this account.</p>
                  ) : txns.map((t) => {
                    const group = t.category_group || "Other";
                    const CatIcon = iconForGroup(group);
                    const amount = Number(t.amount) || 0;
                    return (
                      <div key={t.id} className="ac-txn">
                        <span className="ac-txn-icon cat-chip" style={catVars(group)} aria-hidden><CatIcon /></span>
                        <span className="ac-txn-text">
                          <span className="ac-txn-name">{t.merchant_name || t.description || "Transaction"}</span>
                          <span className="ac-txn-sub">{t.category || group}{t.post_date ? ` · ${new Date(t.post_date).toLocaleDateString("en-AU", { day: "numeric", month: "short" })}` : ""}</span>
                        </span>
                        <span className="ac-txn-amt mh-amount" data-in={amount > 0 || undefined}>{amount > 0 ? signedCents(amount) : audCents(Math.abs(amount))}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
            {isHecs && <HecsCard balance={Math.abs(account.balance)} />}
          </div>

          <div className="ac-col">
            <section className="mh-card ac-card" aria-labelledby="ac-details">
              <div className="ac-card-head"><h2 id="ac-details" className="ac-eyebrow">Account details</h2></div>
              <dl className="ac-card-body ac-dl">
                {details.filter(([, v]) => v).map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd className={/Value|Home loan/.test(k) ? "mh-amount" : undefined}>{v}</dd></div>
                ))}
              </dl>
            </section>

            <section className="mh-card ac-card" aria-labelledby="ac-settings">
              <div className="ac-card-head"><h2 id="ac-settings" className="ac-eyebrow">Settings</h2></div>
              <div className="ac-card-body ac-settings">
                <NameField key={account.name} initial={account.name} onSave={saveName} />
                <div className="ac-switch-row">
                  <span><span className="ac-switch-title" id="ac-nw">Show in net worth</span><span className="ac-switch-sub">Include this balance in your net worth</span></span>
                  <Switch checked={included} disabled={!!closure} onChange={(v) => void toggleNetWorth(v)} label="Show in net worth" />
                </div>
                {txnKey && (
                  <div className="ac-switch-row">
                    <span><span className="ac-switch-title">Include in spending</span><span className="ac-switch-sub">Count this account’s transactions in Spending, your score and cash runway</span></span>
                    <Switch checked={inSpending ?? true} disabled={excluded === null} onChange={(v) => void toggleSpending(v)} label="Include in spending" />
                  </div>
                )}
                {closure ? (
                  <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" disabled={busy} onClick={() => void reopen()}>
                    <ArchiveRestore aria-hidden /> {busy ? "Reopening…" : "Reopen account"}
                  </button>
                ) : closable && (
                  <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => setConfirmClose(true)}>
                    <Archive aria-hidden /> Mark as closed
                  </button>
                )}
                {manual ? (
                  <>
                    <button type="button" className="ac-btn ac-btn--secondary ac-btn--block" onClick={() => setEditOpen(true)}>
                      <Pencil aria-hidden /> Edit details and balance
                    </button>
                    <button type="button" className="ac-btn ac-btn--danger ac-btn--block" onClick={() => setConfirmDelete(true)}>
                      <Trash2 aria-hidden /> Delete account
                    </button>
                  </>
                ) : (
                  <p className="ac-muted">This account came from an earlier bank connection, so its balance can’t be edited here. You can still rename it or hide it.</p>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>

      {manual && (
        <EditAccountDrawer open={editOpen} onOpenChange={setEditOpen} table={parsed.table} row={row}
          onSaved={(r) => { setRow(r); window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT)); toast.success("Details saved"); }} />
      )}
      <ConfirmDialog open={confirmClose} onOpenChange={setConfirmClose} title={`Mark ${account.name} as closed?`}
        description="Past balances and transactions stay. It no longer counts in your net worth from today."
        actions={<>
          <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirmClose(false)}>Cancel</button>
          <button type="button" className="st-btn" disabled={busy} onClick={() => void markClosed()}>{busy ? "Closing…" : "Mark as closed"}</button>
        </>} />
      <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${account.name}?`}
        description="This removes the account and its balance from HelloMaal. Transactions you added stay in Spending. You can’t undo this."
        actions={<>
          <button type="button" className="st-btn st-btn--secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button type="button" className="st-btn st-btn--danger-solid" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : "Delete account"}</button>
        </>} />
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/app" search={{ tab: "accounts" }} className="ac-back"><ChevronLeft aria-hidden /> Accounts</Link>
  );
}

function NameField({ initial, onSave }: { initial: string; onSave: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <div className="st-field">
      <label className="st-flabel" htmlFor="ac-display-name">Display name</label>
      <input id="ac-display-name" className="st-input" value={value} maxLength={60}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => onSave(value)}
        onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
    </div>
  );
}
