import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import * as Alert from "@radix-ui/react-alert-dialog";
import {
  ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Download, EllipsisVertical, Plus, Search, Trash2,
} from "lucide-react";
import { AddHoldingDialog } from "./AddHoldingDialog";
import { HoldingLogo } from "./HoldingLogo";
import { Toast } from "./Toast";
import { Toggle } from "./Toggle";
import {
  fetchHoldings, PREF_LIVE, PREF_PRO, readPref, removeHolding, writePref, type Holding, type HoldingsList,
} from "./api";
import { audCents, compactAud, compactNumber, displaySymbol, pct, signedCents, tone, unitPrice, units } from "./format";
import "@/components/maal/home/home.css";
import "./invest.css";

type Period = "all" | "day";
type SortKey = string;
type Col = {
  key: SortKey;
  label: string;
  align?: "right";
  sort?: (h: Holding) => number | string | null;
  render: (h: Holding) => ReactNode;
};

const PER_PAGE = [10, 25, 50];

function Pill({ value }: { value: number | null }) {
  const t = tone(value);
  return (
    <span className="iv-pill" data-tone={t}>
      {pct(value)}{t === "up" && <ArrowUpRight aria-hidden />}{t === "down" && <ArrowDownRight aria-hidden />}
    </span>
  );
}
const money = (n: number | null, signed = false) => (n === null ? "–" : signed ? signedCents(n) : audCents(n));
const ToneAmt = ({ n }: { n: number | null }) => <span className="mh-amount" data-tone={tone(n)}>{money(n, true)}</span>;

/**
 * Holdings tab (/app/invest/holdings, HEL-143) with Pro view (HEL-144) and
 * Add holding (HEL-145). Sorting, search, filters and pagination are
 * client-side over the user's holdings; figures come from the API.
 */
export function HoldingsPage() {
  const [data, setData] = useState<HoldingsList | null>(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  const [account, setAccount] = useState("all");
  const [period, setPeriod] = useState<Period>("all");
  const [pro, setProState] = useState(() => readPref(PREF_PRO, false));
  const live = useMemo(() => readPref(PREF_LIVE, false), []);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "value", dir: "desc" });
  const [perPage, setPerPage] = useState(25);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<Holding | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    setError(false);
    fetchHoldings(live, ctrl.signal).then(setData).catch((e) => { if (e.name !== "AbortError") setError(true); });
    return () => ctrl.abort();
  }, [live, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const closeToast = useCallback(() => setToast(null), []);
  const setPro = (v: boolean) => { setProState(v); writePref(PREF_PRO, v); };

  const standardCols: Col[] = useMemo(() => [
    { key: "units", label: "Units", align: "right", sort: (h) => h.units, render: (h) => <span className="mh-amount">{units(h.units)}</span> },
    { key: "value", label: "Total value", align: "right", sort: (h) => h.value, render: (h) => <span className="mh-amount">{audCents(h.value)}</span> },
    { key: "price", label: "Unit price", align: "right", sort: (h) => h.price, render: (h) => unitPrice(h.price) },
    period === "all"
      ? { key: "return_pct", label: "Return in %", align: "right", sort: (h) => h.return_pct, render: (h) => <Pill value={h.return_pct} /> }
      : { key: "day_change_pct", label: "Today in %", align: "right", sort: (h) => h.day_change_pct, render: (h) => <Pill value={h.day_change_pct} /> },
    period === "all"
      ? { key: "return_amount", label: "Return in $", align: "right", sort: (h) => h.return_amount, render: (h) => <ToneAmt n={h.return_amount} /> }
      : { key: "day_change", label: "Today in $", align: "right", sort: (h) => h.day_change, render: (h) => <ToneAmt n={h.day_change} /> },
  ], [period]);

  const proCols: Col[] = useMemo(() => [
    { key: "price", label: "Unit price", align: "right", sort: (h) => h.price, render: (h) => unitPrice(h.price) },
    { key: "day_change", label: "Daily performance", align: "right", sort: (h) => h.day_change_pct,
      render: (h) => h.day_change_pct === null ? "–" : <span className="iv-daily"><ToneAmt n={h.day_change} /><Pill value={h.day_change_pct} /></span> },
    { key: "avg_cost", label: "Avg cost", align: "right", sort: (h) => h.avg_cost, render: (h) => <span className="mh-amount">{unitPrice(h.avg_cost)}</span> },
    { key: "cost_basis", label: "Cost basis", align: "right", sort: (h) => h.cost_basis, render: (h) => <span className="mh-amount">{money(h.cost_basis)}</span> },
    { key: "allocation_pct", label: "Allocation", align: "right", sort: (h) => h.allocation_pct, render: (h) => `${h.allocation_pct.toFixed(1)}%` },
    { key: "avg_volume", label: "Avg volume", align: "right", sort: (h) => h.metrics?.avg_volume ?? null, render: (h) => compactNumber(h.metrics?.avg_volume ?? null) },
    { key: "market_cap", label: "Market cap", align: "right", sort: (h) => h.metrics?.market_cap ?? null, render: (h) => compactAud(h.metrics?.market_cap ?? null) },
    { key: "pe", label: "P/E ratio", align: "right", sort: (h) => h.metrics?.pe ?? null, render: (h) => (h.metrics?.pe ?? null) === null ? "N/A" : h.metrics!.pe!.toFixed(1) },
    { key: "week52", label: "52W change %", align: "right", sort: (h) => h.metrics?.week52_change_pct ?? null,
      render: (h) => (h.metrics?.week52_change_pct ?? null) === null ? "N/A" : <Pill value={h.metrics!.week52_change_pct} /> },
  ], []);

  const cols = pro ? proCols : standardCols;
  const nameCol: Col = { key: "name", label: "Holding name", sort: (h) => (displaySymbol(h.symbol) || h.name).toLowerCase(), render: () => null };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.holdings || []).filter((h) => (account === "all" || h.account_key === account)
      && (!q || (h.symbol || "").toLowerCase().includes(q) || h.name.toLowerCase().includes(q)));
  }, [data, account, query]);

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
  useEffect(() => setPage(1), [account, query, perPage, pro]);

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" }));
  }

  function downloadCsv() {
    const head = ["Symbol", "Name", "Account", "Units", "Unit price (AUD)", "Total value (AUD)", "Cost basis (AUD)", "Return (AUD)", "Return %"];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = sorted.map((h) => [displaySymbol(h.symbol), h.name, h.account_name, h.units, h.price ?? "", h.value, h.cost_basis ?? "", h.return_amount ?? "", h.return_pct ?? ""].map(esc).join(","));
    const blob = new Blob([[head.map(esc).join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `maal-holdings-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function confirmRemove() {
    if (!toRemove) return;
    const h = toRemove;
    setToRemove(null);
    try {
      await removeHolding(h.id);
      setToast(`${displaySymbol(h.symbol) || h.name} was removed.`);
      reload();
    } catch {
      setToast("That holding could not be removed. Please try again.");
    }
  }

  const SortHead = ({ c }: { c: Col }) => {
    const active = sort.key === c.key;
    return (
      <th scope="col" className={c.align === "right" ? "iv-r" : undefined} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="iv-th-btn" onClick={() => toggleSort(c.key)}>
          {active && (sort.dir === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />)}
          {c.label}
        </button>
      </th>
    );
  };

  const manualNames = data?.manual_accounts || [];

  return (
    <div className="mh iv">
      <div className="mh-page iv-page">
        <h1 className="sr-only">Holdings</h1>
        <div className="mh-card iv-toolbar">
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
          <span className="iv-divider" aria-hidden />
          <Toggle id="iv-pro" label="Pro view" checked={pro} onChange={setPro} />
          <label className="iv-search">
            <Search aria-hidden />
            <span className="sr-only">Search holdings</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" />
          </label>
          <Menu.Root>
            <Menu.Trigger className="iv-kebab" aria-label="More actions"><EllipsisVertical aria-hidden /></Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={6} className="mh-shell mh-menu iv-menu">
                <Menu.Item className="mh-menu-item" onSelect={() => setAdding(true)}><Plus aria-hidden />Add holding</Menu.Item>
                <Menu.Item className="mh-menu-item" onSelect={downloadCsv} disabled={!sorted.length}><Download aria-hidden />Download CSV</Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </div>

        <div className="mh-card iv-table-card">
          {error ? (
            <p className="mh-empty">Your holdings could not be loaded. <button type="button" className="mh-link-btn" onClick={reload}>Try again</button></p>
          ) : !data ? (
            <div className="iv-table-skel">{[0, 1, 2, 3].map((i) => <div key={i} className="mh-skel" style={{ height: 44 }} />)}</div>
          ) : !data.holdings.length ? (
            <div className="iv-none">
              <p className="iv-none-title">No holdings yet</p>
              <p className="mh-muted">Connect a brokerage account or add a holding to see what you own and how it is tracking.</p>
              <div className="iv-none-actions">
                <button type="button" className="mh-btn-ink" onClick={() => setAdding(true)}>Add holding</button>
                <Link to="/app/accounts/connect" className="mh-btn-outline">Connect accounts</Link>
              </div>
            </div>
          ) : (
            <>
              <div className="iv-scroll" role="region" aria-label="Holdings table" tabIndex={0}>
                <table className="iv-table" data-pro={pro ? "true" : undefined}>
                  <thead>
                    <tr>
                      <SortHead c={nameCol} />
                      {cols.map((c) => <SortHead key={c.key} c={c} />)}
                      <th scope="col"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((h) => (
                      <tr key={h.id}>
                        <th scope="row">
                          <span className="iv-hcell">
                            <HoldingLogo symbol={h.symbol} kind={h.kind} institution={h.institution} size={pro ? 24 : 28} />
                            <span className="iv-hcell-text">
                              {h.symbol ? (
                                <Link to="/app/invest/holding/$symbol" params={{ symbol: h.symbol }} className="iv-hlink">{displaySymbol(h.symbol)}</Link>
                              ) : <span className="iv-hlink">{h.name}</span>}
                              <span className="mh-muted">{h.symbol ? h.name : h.account_name}</span>
                            </span>
                          </span>
                        </th>
                        {cols.map((c) => <td key={c.key} className={c.align === "right" ? "iv-r" : undefined}>{c.render(h)}</td>)}
                        <td className="iv-act">
                          {h.manual && (
                            <Menu.Root>
                              <Menu.Trigger className="iv-icon-btn" aria-label={`Actions for ${displaySymbol(h.symbol) || h.name}`}><EllipsisVertical aria-hidden /></Menu.Trigger>
                              <Menu.Portal>
                                <Menu.Content align="end" sideOffset={4} className="mh-shell mh-menu iv-menu">
                                  <Menu.Item className="mh-menu-item" onSelect={() => setToRemove(h)}><Trash2 aria-hidden />Remove holding</Menu.Item>
                                </Menu.Content>
                              </Menu.Portal>
                            </Menu.Root>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!rows.length && (
                      <tr><td colSpan={cols.length + 2} className="mh-empty">No holdings match your filters.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="iv-pager">
                <label className="iv-pager-size">
                  <span>Items per page</span>
                  <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}>
                    {PER_PAGE.map((n) => <option key={n} value={n}>{n} items</option>)}
                  </select>
                </label>
                <span className="iv-pager-count" aria-live="polite">
                  {sorted.length ? `${(current - 1) * perPage + 1}–${Math.min(current * perPage, sorted.length)} of ${sorted.length}` : "0 of 0"}
                </span>
                <button type="button" className="iv-icon-btn" onClick={() => setPage(current - 1)} disabled={current <= 1} aria-label="Previous page"><ChevronLeft aria-hidden /></button>
                <button type="button" className="iv-icon-btn" onClick={() => setPage(current + 1)} disabled={current >= pages} aria-label="Next page"><ChevronRight aria-hidden /></button>
              </div>
            </>
          )}
        </div>
        {pro && <p className="iv-footnote">Market data for listed securities is delayed and supplied for information only. N/A means the figure is not available for that holding.</p>}
      </div>

      <AddHoldingDialog open={adding} accounts={manualNames} onClose={() => setAdding(false)}
        onSaved={(msg) => { setAdding(false); setToast(msg); reload(); }} />
      <Alert.Root open={!!toRemove} onOpenChange={(o) => { if (!o) setToRemove(null); }}>
        <Alert.Portal>
          <Alert.Overlay className="iv-scrim" />
          <Alert.Content className="mh-shell iv-dialog iv-dialog--sm">
            <div className="iv-dialog-body">
              <Alert.Title className="iv-dialog-title">Remove {displaySymbol(toRemove?.symbol ?? null) || toRemove?.name}?</Alert.Title>
              <Alert.Description className="mh-muted">This removes the holding from your investments and net worth. You can add it again later.</Alert.Description>
              <div className="iv-dialog-foot">
                <Alert.Cancel className="mh-btn-outline">Cancel</Alert.Cancel>
                <Alert.Action className="mh-btn-ink" onClick={confirmRemove}>Remove</Alert.Action>
              </div>
            </div>
          </Alert.Content>
        </Alert.Portal>
      </Alert.Root>
      <Toast message={toast} onClose={closeToast} />
    </div>
  );
}
