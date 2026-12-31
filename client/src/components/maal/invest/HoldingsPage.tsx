import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight, Download, EllipsisVertical, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { ConfirmDialog } from "@/components/maal/settings/ui";
import { AskItem } from "@/components/maal/home/HomeCard";
import { AddHoldingDialog } from "./AddHoldingDialog";
import {
  fetchHoldings, PREF_LIVE, PREF_PRO, readPref, removeHolding, writePref, type Holding, type HoldingsList,
} from "./api";
import { audCents, compactAud, compactNumber, displaySymbol, holdingSymbol, signedCents, tone, unitPrice, units } from "./format";
import { isoDay } from "../../../../../shared/spending-overview.mjs";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { InvestPage, LockedState, MarketNote, PctPill, Switch } from "./ui";

type Period = "all" | "day";
type Col = {
  key: string;
  label: string;
  sort?: (h: Holding) => number | string | null;
  /** Phones show value and return together beside the name, so the separate columns step aside. */
  phone?: "only" | "hide";
  render: (h: Holding) => ReactNode;
};
export type HoldingsSearch = { type?: Holding["kind"] };

const PER_PAGE = [10, 25, 50];
const TYPE_LABELS: Record<Holding["kind"], string> = { etf: "ETFs", stock: "Shares", crypto: "Crypto", managed_fund: "Managed funds", other: "Other" };
const money = (n: number | null, signed = false) => (n === null ? "–" : signed ? signedCents(n) : audCents(n));
const ToneAmt = ({ n }: { n: number | null }) => <span className="mh-amount" data-tone={tone(n)}>{money(n, true)}</span>;

/**
 * Investments › Holdings (/app/invest/holdings, Figma 173:19777, ⋯ menu
 * 173:20261, mobile 554:152272, sheet 554:154061). Account, period, Pro view
 * and search filter the member's holdings client-side; Edit holdings lets
 * them change or remove holdings they entered themselves, including ones
 * saved by the earlier manual asset forms.
 */
export function HoldingsPage({ search }: { search: HoldingsSearch }) {
  const navigate = useNavigate();
  const [data, setData] = useState<HoldingsList | null>(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  const [account, setAccount] = useState("all");
  const [period, setPeriod] = useState<Period>("all");
  const [pro, setProState] = useState(() => readPref(PREF_PRO, false));
  const live = useMemo(() => readPref(PREF_LIVE, false), []);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: "value", dir: "desc" });
  const [perPage, setPerPage] = useState(25);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editing, setEditing] = useState<Holding | null>(null);
  const [toRemove, setToRemove] = useState<Holding | null>(null);
  const type = search.type;

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    fetchHoldings(live, ctrl.signal).then(setData).catch((e) => { if (e.name !== "AbortError") setError(true); });
    return () => ctrl.abort();
  }, [live, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const setPro = (v: boolean) => { setProState(v); writePref(PREF_PRO, v); };

  const nameCol: Col = { key: "name", label: "Holding name", sort: (h) => (displaySymbol(h.symbol) || h.name).toLowerCase(), render: () => null };
  const phoneCol: Col = useMemo(() => ({
    key: "value", label: "Total value", sort: (h) => h.value, phone: "only",
    render: (h) => <span className="iv-phone-fig"><span className="mh-amount">{audCents(h.value)}</span><PctPill value={period === "all" || pro ? h.return_pct : h.day_change_pct} signed /></span>,
  }), [period, pro]);
  const standardCols: Col[] = useMemo(() => [
    { key: "units", label: "Units", sort: (h) => h.units, render: (h) => <span className="mh-amount">{units(h.units)}</span> },
    { key: "value", label: "Total value", sort: (h) => h.value, phone: "hide", render: (h) => <span className="mh-amount">{audCents(h.value)}</span> },
    { key: "allocation_pct", label: "Portfolio %", sort: (h) => h.allocation_pct, render: (h) => `${h.allocation_pct.toFixed(1)}%` },
    { key: "price", label: "Unit price", sort: (h) => h.price, render: (h) => unitPrice(h.price) },
    period === "all"
      ? { key: "return_pct", label: "Return in %", sort: (h) => h.return_pct, phone: "hide", render: (h) => <PctPill value={h.return_pct} signed /> }
      : { key: "day_change_pct", label: "Today in %", sort: (h) => h.day_change_pct, phone: "hide", render: (h) => <PctPill value={h.day_change_pct} signed /> },
    period === "all"
      ? { key: "return_amount", label: "Return in $", sort: (h) => h.return_amount, render: (h) => <ToneAmt n={h.return_amount} /> }
      : { key: "day_change", label: "Today in $", sort: (h) => h.day_change, render: (h) => <ToneAmt n={h.day_change} /> },
  ], [period]);
  const proCols: Col[] = useMemo(() => [
    { key: "price", label: "Unit price", sort: (h) => h.price, render: (h) => unitPrice(h.price) },
    { key: "day_change", label: "Today", sort: (h) => h.day_change_pct,
      render: (h) => h.day_change_pct === null ? "–" : <span className="iv-move"><ToneAmt n={h.day_change} /><PctPill value={h.day_change_pct} /></span> },
    { key: "avg_cost", label: "Avg cost", sort: (h) => h.avg_cost, render: (h) => <span className="mh-amount">{unitPrice(h.avg_cost)}</span> },
    { key: "cost_basis", label: "Cost basis", sort: (h) => h.cost_basis, render: (h) => <span className="mh-amount">{money(h.cost_basis)}</span> },
    { key: "allocation_pct", label: "Portfolio %", sort: (h) => h.allocation_pct, render: (h) => `${h.allocation_pct.toFixed(1)}%` },
    { key: "avg_volume", label: "Avg volume", sort: (h) => h.metrics?.avg_volume ?? null, render: (h) => compactNumber(h.metrics?.avg_volume ?? null) },
    { key: "market_cap", label: "Market cap", sort: (h) => h.metrics?.market_cap ?? null, render: (h) => compactAud(h.metrics?.market_cap ?? null) },
    { key: "pe", label: "P/E ratio", sort: (h) => h.metrics?.pe ?? null, render: (h) => (h.metrics?.pe ?? null) === null ? "N/A" : h.metrics!.pe!.toFixed(1) },
    { key: "week52", label: "52-week change", sort: (h) => h.metrics?.week52_change_pct ?? null,
      render: (h) => (h.metrics?.week52_change_pct ?? null) === null ? "N/A" : <PctPill value={h.metrics!.week52_change_pct} signed /> },
  ], []);
  const cols = useMemo(() => [phoneCol, ...(pro ? proCols : standardCols)], [phoneCol, pro, proCols, standardCols]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.holdings || []).filter((h) => (account === "all" || h.account_key === account)
      && (!type || h.kind === type)
      && (!q || (h.symbol || "").toLowerCase().includes(q) || h.name.toLowerCase().includes(q)));
  }, [data, account, query, type]);

  const sorted = useMemo(() => {
    // A sort column hidden by the current view falls back to total value.
    const col = [nameCol, ...cols].find((c) => c.key === sort.key);
    const get = col?.sort || ((h: Holding) => h.value);
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const x = get(a); const y = get(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1; // blanks last either way
      if (y === null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }, [filtered, cols, sort]); // eslint-disable-line react-hooks/exhaustive-deps

  const pages = Math.max(1, Math.ceil(sorted.length / perPage));
  const current = Math.min(page, pages);
  const rows = sorted.slice((current - 1) * perPage, current * perPage);
  useEffect(() => setPage(1), [account, query, perPage, pro, type]);

  function toggleSort(key: string) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));
  }

  function downloadCsv() {
    const head = ["Symbol", "Name", "Account", "Units", "Unit price (AUD)", "Total value (AUD)", "Cost basis (AUD)", "Return (AUD)", "Return %"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = sorted.map((h) => [displaySymbol(h.symbol), h.name, h.account_name, h.units, h.price ?? "", h.value, h.cost_basis ?? "", h.return_amount ?? "", h.return_pct ?? ""].map(esc).join(","));
    const blob = new Blob([[head.map(esc).join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `hellomaal-holdings-${isoDay(new Date())}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function confirmRemove() {
    if (!toRemove) return;
    const h = toRemove;
    setToRemove(null);
    try {
      await removeHolding(h.id);
      toast.success(`${displaySymbol(h.symbol) || h.name} was removed.`);
      reload();
    } catch {
      toast.error("That holding could not be removed. Please try again.");
    }
  }

  const SortHead = ({ c, first }: { c: Col; first?: boolean }) => {
    const active = sort.key === c.key;
    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th scope="col" className={first ? undefined : "iv-r"} data-phone={c.phone} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="iv-th-btn" data-active={active ? "true" : undefined} onClick={() => toggleSort(c.key)}>
          {c.label}<Icon aria-hidden />
        </button>
      </th>
    );
  };

  const manualNames = data?.manual_accounts || [];
  const hasManual = !!data?.holdings.some((h) => h.editable);
  const empty = !!data && !data.holdings.length;

  return (
    <InvestPage title="Holdings">
      {empty ? (
        <div className="iv-top"><LockedState onAdd={() => setAdding(true)} /></div>
      ) : (
        <section className="mh-card iv-holdings iv-top" aria-labelledby="iv-hold-label">
          <div className="iv-hold-head">
            <h2 className="mh-card-label" id="iv-hold-label">Holdings</h2>
            <div className="iv-toolbar">
              <label className="iv-select">
                <span className="sr-only">Account</span>
                <select value={account} onChange={(e) => setAccount(e.target.value)}>
                  <option value="all">All accounts</option>
                  {(data?.accounts || []).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
                </select>
                <ChevronDown aria-hidden />
              </label>
              {!pro && (
                <label className="iv-select">
                  <span className="sr-only">Return period</span>
                  <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
                    <option value="all">Since purchase</option>
                    <option value="day">Today</option>
                  </select>
                  <ChevronDown aria-hidden />
                </label>
              )}
              <Switch id="iv-pro" label="Pro view" checked={pro} onChange={setPro} />
              <label className="iv-search">
                <Search aria-hidden />
                <span className="sr-only">Search holdings</span>
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search holdings" />
              </label>
              <span className="iv-tool-end">
              {/* Not modal: a modal menu that opens a pop-up leaves the page unclickable after it closes. */}
              <Menu.Root modal={false}>
                <Menu.Trigger className="hp-iconbtn iv-kebab" aria-label="More actions"><EllipsisVertical aria-hidden /></Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content align="end" sideOffset={6} className="mh iv-menu">
                    <AskItem className="iv-menu-item"
                      question="How are my holdings performing, and how concentrated is my portfolio across them?" />
                    <Menu.Item className="iv-menu-item" onSelect={() => setAdding(true)}><Plus aria-hidden />Add holding</Menu.Item>
                    <Menu.Item className="iv-menu-item" disabled={!hasManual} onSelect={() => setEditMode(true)}><Pencil aria-hidden />Edit holdings</Menu.Item>
                    <Menu.Item className="iv-menu-item" disabled={!sorted.length} onSelect={downloadCsv}><Download aria-hidden />Download CSV</Menu.Item>
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
              </span>
            </div>
          </div>

          {(type || editMode) && (
            <div className="iv-filter-row">
              {type && (
                <button type="button" className="iv-filter-chip" onClick={() => navigate({ to: "/app/invest/holdings", search: {} })}
                  aria-label={`Showing ${TYPE_LABELS[type]} only. Show all holdings`}>
                  {TYPE_LABELS[type]}<X aria-hidden />
                </button>
              )}
              {editMode && (
                <p className="iv-edit-bar" role="status">
                  Editing holdings you entered yourself. Holdings from a bank feed cannot be changed here.
                  <button type="button" className="hp-btn hp-btn--ink" onClick={() => setEditMode(false)}>Done</button>
                </p>
              )}
            </div>
          )}

          {error ? (
            <p className="iv-muted iv-pad">Your holdings could not be loaded. <button type="button" className="hp-link" onClick={reload}>Try again</button></p>
          ) : !data ? (
            <div className="iv-pad" style={{ display: "grid", gap: 8 }}>{[0, 1, 2, 3].map((i) => <div key={i} className="mh-skel" style={{ height: 44 }} />)}</div>
          ) : (
            <>
              <div className="iv-scroll" role="region" aria-label="Holdings table" tabIndex={0}>
                <table className="iv-table iv-table--holdings" data-pro={pro ? "true" : undefined} data-edit={editMode ? "true" : undefined}>
                  <thead>
                    <tr>
                      <SortHead c={nameCol} first />
                      {cols.map((c) => <SortHead key={`${c.key}-${c.phone}`} c={c} />)}
                      {editMode && <th scope="col" className="iv-r"><span className="sr-only">Edit</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((h) => (
                      <tr key={h.id}>
                        <th scope="row">
                          <span className="iv-hcell">
                            <AssetLogo symbol={h.symbol} kind={h.kind} size={pro ? 26 : 30} />
                            <span className="iv-hcell-text">
                              {h.symbol ? (
                                <Link to="/app/invest/holding/$symbol" params={{ symbol: holdingSymbol(h) }} className="iv-sym">{displaySymbol(h.symbol)}</Link>
                              ) : <span className="iv-sym">{h.name}</span>}
                              <span className="iv-sub">{h.symbol ? h.name : h.account_name}</span>
                            </span>
                          </span>
                        </th>
                        {cols.map((c) => <td key={`${c.key}-${c.phone}`} className="iv-r" data-phone={c.phone}>{c.render(h)}</td>)}
                        {editMode && (
                          <td className="iv-r iv-row-actions">
                            {h.editable ? (
                              <>
                                <button type="button" className="hp-iconbtn" onClick={() => setEditing(h)} aria-label={`Edit ${displaySymbol(h.symbol) || h.name}`}><Pencil aria-hidden /></button>
                                <button type="button" className="hp-iconbtn iv-danger" onClick={() => setToRemove(h)} aria-label={`Remove ${displaySymbol(h.symbol) || h.name}`}><Trash2 aria-hidden /></button>
                              </>
                            ) : <span className="iv-sub">Bank feed</span>}
                          </td>
                        )}
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr><td colSpan={cols.length + (editMode ? 2 : 1)} className="mh-empty">No holdings match your filters.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="iv-pager">
                <label className="iv-pager-size">
                  <span>Items per page</span>
                  <span className="iv-select">
                    <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))} aria-label="Items per page">
                      {PER_PAGE.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <ChevronDown aria-hidden />
                  </span>
                </label>
                <span className="iv-pager-count" aria-live="polite">
                  {sorted.length ? `${(current - 1) * perPage + 1}–${Math.min(current * perPage, sorted.length)} of ${sorted.length}` : "0 of 0"}
                </span>
                <span className="iv-pager-nav">
                <button type="button" className="hp-iconbtn" onClick={() => setPage(current - 1)} disabled={current <= 1} aria-label="Previous page"><ChevronLeft aria-hidden /></button>
                <button type="button" className="hp-iconbtn" onClick={() => setPage(current + 1)} disabled={current >= pages} aria-label="Next page"><ChevronRight aria-hidden /></button>
                </span>
              </div>
            </>
          )}
        </section>
      )}
      {pro && <p className="iv-footnote">N/A means the figure is not available for that holding.</p>}
      <MarketNote />

      <AddHoldingDialog open={adding || !!editing} accounts={manualNames} editing={editing}
        onClose={() => { setAdding(false); setEditing(null); }}
        onSaved={(msg) => {
          const wasAdding = !editing;
          setAdding(false); setEditing(null);
          toast.success(msg, wasAdding ? { action: { label: "Add another", onClick: () => setAdding(true) } } : undefined);
          reload();
        }} />
      <ConfirmDialog open={!!toRemove} onOpenChange={(o) => { if (!o) setToRemove(null); }}
        title={`Remove ${displaySymbol(toRemove?.symbol ?? null) || toRemove?.name || "holding"}?`}
        description="This removes the holding from your investments and net worth. You can add it again later."
        actions={<>
          <button type="button" className="ac-btn ac-btn--secondary" onClick={() => setToRemove(null)}>Cancel</button>
          <button type="button" className="ac-btn ac-btn--danger" onClick={confirmRemove}>Remove</button>
        </>} />
    </InvestPage>
  );
}
