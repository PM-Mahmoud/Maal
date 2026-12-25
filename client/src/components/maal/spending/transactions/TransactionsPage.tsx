import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowLeft, Download, Filter, ListChecks, MoreVertical, Plus, Repeat, Scale, Search, SlidersHorizontal, Upload, X } from "lucide-react";
import { getSubscriptions, setTransactionCategory } from "@/lib/transactions-depth.functions";
import { deleteOwnTransactions } from "@/lib/transactions.functions";
import { AskSparkButton } from "@/components/maal/home/HomeCard";
import { signedCents } from "@/components/maal/home/format";
import { RulesModal } from "@/components/maal/transactions/RulesModal";
import {
  accountKey, activeFilterCount, detailFlags, emptyFilters, exportFilename, fetchRange, FILTER_PARAMS, filterChips,
  filtersFromParams, filtersToParams, filterTransactions, groupOf, merchantOf, sortTransactions, summarise,
  transactionsToCsv, type SortKey, type TxnFilters,
} from "../../../../../../shared/transactions-list.mjs";
import {
  bulkEdit, TransactionDetailMount, TransactionEditDrawer, undoPlan, type EditableRow, type EditView,
} from "../transaction-detail/TransactionDetailMount";
import { CreateRuleDialog, ruleStartFrom, type RuleStart } from "../categories/CreateRuleDialog";
import { BudgetMove } from "./BudgetMove";
import { BulkBar } from "./BulkBar";
import { BankSyncNotice } from "./BankSyncNotice";
import { AddTransactionDrawer } from "./AddTransactionDrawer";
import { ExportDialog } from "./ExportDialog";
import { TxDialog } from "./TxDrawer";
import { FiltersDrawer } from "./FiltersDrawer";
import { RecurringView, ReconcileView } from "./SecondaryViews";
import { longDate, TransactionsTable } from "./TransactionsTable";
import { StatementImportDialog } from "./StatementImportDialog";
import { describeAccount, useTransactionsData, type Txn } from "./useTransactionsData";
import { LockedState } from "../ui";
import { Notice } from "@/components/maal/app/Notice";
import "@/components/maal/home/home.css";
import "../spending.css";
import "./transactions.css";

type View = "list" | "recurring" | "reconcile";
type Toast = { tone: "ok" | "error"; text: string; addedId?: string; onUndo?: () => void; rule?: RuleStart } | null;

/**
 * Transactions list (/app/transactions, redesign session 2, HEL-91..95):
 * search, filters, CSV export of the filtered rows, and manual add. The old
 * page's tools (CSV import, rules, recurring, reconciliation) live in the
 * More menu. Rows open the Transaction detail drawer via ?txn=<id>.
 *
 * Rows come from the date-ranged GET /api/v1/reports/transactions: the last
 * 3 years by default, or exactly the chosen date filter (capped at 3 years),
 * so search, filters and export see the whole range, not just the latest 500.
 */
export function TransactionsPage() {
  const search = new URLSearchParams(useLocation({ select: (location) => location.searchStr }));
  const statementRequested = search.get("import") === "statement";
  const addRequested = search.get("add") === "transaction";
  const importRun = search.get("sync") === "queued" ? search.get("import_run") : null;
  const bankSyncRunId = importRun && /^[1-9]\d{0,18}$/.test(importRun) ? importRun : null;
  const today = useMemo(() => new Date(), []);
  // HEL-208: filters live in the URL (?category=…&min=…) so they survive reloads and can be shared.
  const [filters, setFilters] = useState<TxnFilters>(() => filtersFromParams(new URLSearchParams(window.location.search)));
  useEffect(() => {
    const url = new URL(window.location.href);
    for (const k of FILTER_PARAMS) url.searchParams.delete(k);
    for (const [k, v] of filtersToParams(filters)) url.searchParams.append(k, v);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [filters]);
  const range = useMemo(() => fetchRange(filters, today), [filters.from, filters.to, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useTransactionsData(range.from, range.to);
  const { reload } = data;

  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "date", dir: "desc" });
  const [view, setView] = useState<View>("list");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(addRequested);
  const [exportOpen, setExportOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ruleFrom, setRuleFrom] = useState<RuleStart | null>(null);
  const [importOpen, setImportOpen] = useState(statementRequested);
  const [toast, setToast] = useState<Toast>(null);
  // Longer when there is something to read or undo.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.onUndo || toast.addedId || toast.rule || toast.tone === "error" ? 8000 : 5000);
    return () => clearTimeout(t);
  }, [toast]);
  const [version, setVersion] = useState(0);
  // HEL-206 multi-select: ids of selected rows; only rows still on screen count.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkView, setBulkView] = useState<EditView | null>(null);
  const [excluding, setExcluding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Figma 140:651: All | Subscriptions. Subscriptions = the payments behind the
  // subscriptions on the Recurring page (GET /v1/transactions/subscriptions).
  const [scope, setScope] = useState<"all" | "subs">("all");
  const [subIds, setSubIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (scope !== "subs") return;
    let live = true;
    void getSubscriptions().then((list) => { if (live) setSubIds(new Set(list.flatMap((x) => x.transaction_ids))); });
    return () => { live = false; };
  }, [scope, version]);
  // Checkboxes only show in select mode (More › Select transactions).
  const [selecting, setSelecting] = useState(false);
  useEffect(() => {
    if (statementRequested) setImportOpen(true);
  }, [statementRequested]);

  function dropParam(name: string) {
    // Read the live URL: it carries the filter params this page writes with replaceState.
    const live = new URL(window.location.href);
    live.searchParams.delete(name);
    window.history.replaceState(window.history.state, "", live);
  }
  function closeImport() {
    setImportOpen(false);
    if (statementRequested) dropParam("import");
  }
  function changeAddOpen(open: boolean) {
    setAddOpen(open);
    if (!open && addRequested) dropParam("add");
  }

  const refresh = useCallback(async () => { await reload(); setVersion((v) => v + 1); }, [reload]);
  const say = (tone: "ok" | "error", text: string) => setToast({ tone, text });

  const flags = useMemo(() => detailFlags(data.rows), [data.rows]);
  const filtered = useMemo(() => {
    const rows = filterTransactions(data.rows, filters);
    if (scope !== "subs") return rows;
    return rows.filter((t) => subIds?.has(String(t.id)));
  }, [data.rows, filters, scope, subIds]);
  const sorted = useMemo(() => sortTransactions(filtered, sort.key, sort.dir), [filtered, sort]);
  const summary = useMemo(() => summarise(filtered), [filtered]);
  const selectedRows = useMemo(() => sorted.filter((t) => selected.has(String(t.id))), [sorted, selected]);
  const ownIds = useMemo(() => selectedRows.filter((t) => t.own_entry).map((t) => t.id), [selectedRows]);
  const nFilters = activeFilterCount(filters);
  const narrowing = nFilters > 0 || filters.query.trim() !== "";

  // Options for the filter drawer, with counts across all rows.
  const accountOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data.rows) counts.set(accountKey(t), (counts.get(accountKey(t)) || 0) + 1);
    return [...counts.entries()]
      .map(([key, count]) => ({ ...describeAccount(key, data.accounts), count }))
      .sort((a, b) => (a.key === "manual" ? 1 : b.key === "manual" ? -1 : a.label.localeCompare(b.label)));
  }, [data.rows, data.accounts]);
  const groupOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data.rows) counts.set(groupOf(t), (counts.get(groupOf(t)) || 0) + 1);
    const names = new Set<string>([...data.groups.map((g) => g.group), ...counts.keys()]);
    return [...names].map((group) => ({ group, count: counts.get(group) || 0 }))
      .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group));
  }, [data.rows, data.groups]);
  const merchantOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of data.rows) counts.set(merchantOf(t), (counts.get(merchantOf(t)) || 0) + 1);
    return [...counts.entries()].map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [data.rows]);
  const tagOptions = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; color?: string; count: number }>();
    for (const t of data.rows) {
      for (const g of t.tags || []) {
        const id = String(g.id);
        const cur = byId.get(id) || { id, name: g.name, color: g.color, count: 0 };
        cur.count++;
        byId.set(id, cur);
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data.rows]);

  const clearSelection = useCallback(() => setSelected(new Set()), []);
  const toggle = useCallback((id: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  }), []);
  const toggleMany = useCallback((ids: string[], on: boolean) => setSelected((s) => {
    const next = new Set(s);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  }), []);

  // Esc clears the selection (drawers and menus handle their own Esc first).
  const hasSelection = selectedRows.length > 0;
  useEffect(() => {
    if (!hasSelection || bulkView) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector("[role=dialog], [role=menu]")) return;
      clearSelection();
      setSelecting(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasSelection, bulkView, clearSelection]);

  const asEditable = (rows: Txn[]) => rows as unknown as EditableRow[];
  const plural = (n: number) => `${n.toLocaleString("en-AU")} transaction${n === 1 ? "" : "s"}`;

  async function excludeSelected() {
    const rows = asEditable(selectedRows);
    const changes = { hidden: true };
    const plan = undoPlan(rows, changes);
    setExcluding(true);
    try {
      const count = await bulkEdit(rows.map((r) => r.id), changes);
      clearSelection();
      void refresh();
      setToast({
        tone: "ok", text: `Excluded ${plural(count)} from your spending.`,
        onUndo: () => {
          setToast(null);
          void (async () => {
            try {
              for (const step of plan) await bulkEdit(step.ids, step.changes);
              say("ok", "Changes undone.");
            } catch (e) { say("error", (e as Error).message); }
            void refresh();
          })();
        },
      });
    } catch (e) { say("error", (e as Error).message); }
    finally { setExcluding(false); }
  }

  async function deleteSelected() {
    setDeleting(true);
    try {
      const count = await deleteOwnTransactions(ownIds);
      clearSelection();
      say("ok", `Deleted ${plural(count)}.`);
    } catch (e) { say("error", (e as Error).message); }
    finally {
      setDeleting(false);
      setConfirmDelete(false);
      void refresh(); // an error part-way through still deleted some
    }
  }

  function onSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "date" || key === "amount" ? "desc" : "asc" }));
  }

  async function onCategory(t: Txn, group: string, category: string) {
    const ok = await setTransactionCategory(Number(t.id), group, category || undefined);
    if (ok) {
      setToast({ tone: "ok", text: `Moved “${t.description || "transaction"}” to ${category || group}.`, rule: ruleStartFrom(t, group, category) });
      void refresh();
    }
    else say("error", "Couldn’t change the category. Please try again.");
  }

  function doExport() {
    const csv = transactionsToCsv(sorted, { accountLabel: (t) => describeAccount(accountKey(t), data.accounts).label, flags });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = exportFilename(filters, today);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say("ok", `Exported ${sorted.length.toLocaleString("en-AU")} transaction${sorted.length === 1 ? "" : "s"} as CSV.`);
  }

  const chips = filterChips(filters, {
    today,
    accountLabel: (k) => describeAccount(k, data.accounts).label,
    tagLabel: (id) => tagOptions.find((g) => g.id === id)?.name || "Tag",
  });
  const chipRow = chips.length > 0 && (
    <div className="tx-chips" role="group" aria-label="Filters in use">
      {chips.map((c) => (
        <button key={c.key} type="button" className="tx-filter-chip" onClick={() => setFilters((f) => ({ ...f, ...c.patch }))}
          aria-label={`Remove filter: ${c.label}`}>
          <span className="tx-filter-chip-text">{c.label}</span><X aria-hidden />
        </button>
      ))}
      <button type="button" className="tx-link tx-small" onClick={() => setFilters((f) => ({ ...emptyFilters(), query: f.query }))}>Clear all</button>
    </div>
  );
  // "No transactions yet" only without a date filter; a filtered empty range is a "no match".
  const empty = !data.loading && !data.error && data.rows.length === 0 && !filters.from && !filters.to;

  return (
    <div className="mh sp tx">
      <div className="mh-page tx-page">
        <h1 className="sr-only">Transactions</h1>

        {bankSyncRunId && <BankSyncNotice key={bankSyncRunId} runId={bankSyncRunId} onComplete={refresh} />}
        {toast && (
          <Notice title={toast.text} text={toast.rule ? "Sort the next ones like this too?" : toast.addedId && <BudgetMove key={toast.addedId} id={toast.addedId} />} tone={toast.tone}
            onClose={() => setToast(null)} action={toast.onUndo ? { label: "Undo", onClick: toast.onUndo }
              : toast.rule && { label: "Make a rule", onClick: () => { setRuleFrom(toast.rule ?? null); setToast(null); } }} />
        )}

        {empty && view === "list" ? (
          <LockedState tab="transactions" onImport={() => setImportOpen(true)} onAdd={() => setAddOpen(true)} />
        ) : (
        <section className="mh-card tx-card" aria-labelledby="tx-card-label">
          <div className="mh-card-head tx-head">
            {view === "list" ? (
              <>
                <h2 className="sr-only" id="tx-card-label">Transactions</h2>
                {!empty && (
                  <div className="sp-seg tx-scope" role="group" aria-label="Show">
                    <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}>All</button>
                    <button type="button" aria-pressed={scope === "subs"} onClick={() => setScope("subs")}>Subscriptions</button>
                  </div>
                )}
              </>
            ) : (
              <button type="button" className="mh-card-label tx-back" onClick={() => setView("list")} id="tx-card-label">
                <ArrowLeft aria-hidden /> {view === "recurring" ? "Recurring payments" : "Reconcile accounts"}
              </button>
            )}
            <div className="tx-tools">
              {view === "list" && !empty && (
                <>
                  <label className="tx-search">
                    <Search aria-hidden />
                    <span className="sr-only">Search transactions</span>
                    <input type="search" value={filters.query} placeholder="Search transactions"
                      onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))} />
                    {filters.query && (
                      <button type="button" className="tx-search-clear" aria-label="Clear search"
                        onClick={() => setFilters((f) => ({ ...f, query: "" }))}><X aria-hidden /></button>
                    )}
                  </label>
                  <button type="button" className="tx-toolbtn" onClick={() => setFiltersOpen(true)}
                    aria-label={nFilters ? `Filters, ${nFilters} on` : "Filters"} data-on={nFilters > 0}>
                    <Filter aria-hidden />
                    {nFilters > 0 && <span className="tx-badge" aria-hidden>{nFilters}</span>}
                  </button>
                </>
              )}
              <AskSparkButton label="Ask HelloMaal about your transactions"
                question="Can you look over my recent transactions and point out anything unusual, any subscriptions I might have forgotten, and where my money is mostly going?" />
              <Menu.Root modal={false}>
                <Menu.Trigger className="tx-toolbtn" aria-label="More transaction options"><MoreVertical aria-hidden /></Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content align="end" sideOffset={6} className="mh-shell tx-menu">
                    <Menu.Item className="tx-menu-item" disabled={!data.rows.length} onSelect={() => setExportOpen(true)}><Download aria-hidden /> Export as CSV</Menu.Item>
                    <Menu.Item className="tx-menu-item" onSelect={() => setImportOpen(true)}>
                      <Upload aria-hidden /> Import CSV statement
                    </Menu.Item>
                    <Menu.Item className="tx-menu-item" disabled={!data.rows.length || view !== "list"}
                      onSelect={() => { if (selecting) { clearSelection(); setSelecting(false); } else setSelecting(true); }}>
                      <ListChecks aria-hidden /> {selecting ? "Stop selecting" : "Select transactions"}
                    </Menu.Item>
                    <Menu.Separator className="tx-menu-sep" />
                    <Menu.Item className="tx-menu-item" onSelect={() => setView("recurring")}><Repeat aria-hidden /> Recurring payments</Menu.Item>
                    <Menu.Item className="tx-menu-item" onSelect={() => setView("reconcile")}><Scale aria-hidden /> Reconcile accounts</Menu.Item>
                    <Menu.Item className="tx-menu-item" onSelect={() => setRulesOpen(true)}><SlidersHorizontal aria-hidden /> Categorisation rules</Menu.Item>
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
              <button type="button" className="tx-add-btn" onClick={() => setAddOpen(true)}>
                <Plus aria-hidden /><span className="tx-add-text">Add transaction</span>
              </button>
            </div>
          </div>

          {view === "recurring" ? <RecurringView version={version} /> : view === "reconcile" ? <ReconcileView accounts={data.accounts} /> : data.loading ? (
            <div className="tx-pad tx-stack">{[0, 1, 2, 3, 4, 5].map((k) => <div key={k} className="mh-skel" style={{ height: 40 }} />)}</div>
          ) : data.error && data.rows.length === 0 ? (
            <div className="mh-empty tx-pad" role="alert">
              <p className="m-0">Your transactions couldn’t load right now. {data.error}</p>
              <button type="button" className="mh-btn-outline mt-4" onClick={() => void refresh()}>Try again</button>
            </div>
          ) : empty ? (
            <div className="tx-empty" hidden>
              <p className="tx-empty-title">No transactions yet</p>
              <p className="tx-muted">Connect a bank and your transactions sync automatically. You can also import a CSV statement or add one by hand.</p>
              <div className="tx-empty-actions">
                <Link to="/app/accounts/connect" className="tx-btn-ink">Connect a bank</Link>
                <button type="button" className="tx-btn-line" onClick={() => setImportOpen(true)}>
                  <Upload aria-hidden /> Import CSV
                </button>
                <button type="button" className="tx-btn-line" onClick={() => setAddOpen(true)}><Plus aria-hidden /> Add transaction</button>
              </div>
              <p className="tx-muted tx-small">CSV columns: Date, Description, Amount. Dates like 24/11/2026 or 24 Nov 2026.</p>
            </div>
          ) : (
            <>
              {chipRow}
              {data.error && <p className="tx-error tx-pad-x" role="alert">Couldn’t refresh: {data.error} Showing what was loaded earlier.</p>}
              {sorted.length > 0 && <dl className="tx-summary" aria-label="Summary of the transactions shown">
                <div><dt>Transactions</dt><dd>{summary.count.toLocaleString("en-AU")}</dd></div>
                <div className="tx-summary-range"><dt>Date range</dt><dd>{summary.from ? `${longDate(summary.from)} – ${longDate(summary.to)}` : "–"}</dd></div>
                <div><dt>Money out</dt><dd className="mh-amount">{signedCents(summary.moneyOut)}</dd></div>
                <div><dt>Money in</dt><dd className="mh-amount" data-in={summary.moneyIn > 0}>{signedCents(summary.moneyIn)}</dd></div>
              </dl>}
              {data.truncated && (
                <p className="tx-muted tx-small tx-pad-x" role="status">
                  {/* db/reports.js keeps the newest 20,000 rows of the range and drops the oldest. */}
                  Showing the most recent 20,000 transactions in this range — narrow the dates to see older ones.
                </p>
              )}
              {range.clamped && (
                <p className="tx-muted tx-small tx-pad-x" role="status">
                  Showing up to 3 years at a time, from {longDate(range.from)} to {longDate(range.to)}.
                </p>
              )}
              {sorted.length === 0 ? (
                <div className="mh-empty tx-pad">
                  <p className="m-0">{scope === "subs" && !narrowing ? (subIds ? "No subscriptions found in your transactions yet." : "Looking for subscriptions…") : <>No transactions match{filters.query ? ` “${filters.query}”` : ""}{nFilters ? " with these filters" : ""}.</>}</p>
                  <button type="button" className="mh-btn-outline mt-4" onClick={() => setFilters(emptyFilters())}>Clear search and filters</button>
                </div>
              ) : (
                <TransactionsTable key={JSON.stringify(filters) + sort.key + sort.dir} rows={sorted} accounts={data.accounts}
                  groups={data.groups} sort={sort} onSort={onSort} onCategory={onCategory} query={filters.query}
                  selected={selected} onToggle={toggle} onToggleMany={toggleMany} selectable={selecting} />
              )}
            </>
          )}
        </section>
        )}
      </div>

      <FiltersDrawer open={filtersOpen} onOpenChange={setFiltersOpen} value={filters} onApply={setFilters}
        accounts={accountOptions} groups={groupOptions} merchants={merchantOptions} tags={tagOptions} flags={flags} today={today} />
      <AddTransactionDrawer open={addOpen} onOpenChange={changeAddOpen} groups={data.groups} accounts={data.accounts} today={today}
        onAdded={(text, addedId) => { setToast({ tone: "ok", text, addedId }); void refresh(); }} />
      <ExportDialog open={exportOpen} onOpenChange={setExportOpen} count={sorted.length} filtered={narrowing}
        onExport={doExport} onOpenFilters={() => { setExportOpen(false); setFiltersOpen(true); }} />
      {importOpen && <StatementImportDialog accounts={data.accounts} onClose={closeImport} onImport={(result) => {
        closeImport();
        say(result.ok ? "ok" : "error", result.message);
        void refresh();
      }} />}
      {rulesOpen && <RulesModal onClose={() => setRulesOpen(false)} onApplied={() => void refresh()} />}
      {ruleFrom && (
        <CreateRuleDialog open from={ruleFrom} onClose={() => setRuleFrom(null)}
          onCreated={(message) => { say("ok", message); void refresh(); }} />
      )}
      <TransactionDetailMount onChanged={() => void refresh()} />
      {view === "list" && selecting && !bulkView && (
        <BulkBar count={selectedRows.length} deletable={ownIds.length} busy={excluding || deleting} onDelete={() => setConfirmDelete(true)} onClear={() => { clearSelection(); setSelecting(false); }}
          onCategorise={() => setBulkView("category")} onTag={() => setBulkView("tags")} onExclude={() => void excludeSelected()} />
      )}
      <TxDialog open={confirmDelete && ownIds.length > 0} onOpenChange={(open) => { if (!deleting) setConfirmDelete(open); }}
        title={`Delete ${plural(ownIds.length)}?`}>
        <p className="tx-dialog-text">
          This can’t be undone. Their categories, splits, tags and notes go too.
          {ownIds.length < selectedRows.length && ` ${plural(selectedRows.length - ownIds.length)} from your bank will stay, because bank transactions can only be excluded.`}
        </p>
        <button type="button" className="tx-btn-ink" onClick={() => void deleteSelected()} disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</button>
        <button type="button" className="tx-btn-line" onClick={() => setConfirmDelete(false)} disabled={deleting}>Cancel</button>
      </TxDialog>
      {bulkView && selectedRows.length > 0 && (
        <TransactionEditDrawer key={bulkView} rows={asEditable(selectedRows)} initialView={bulkView}
          onClose={() => setBulkView(null)}
          onChanged={() => void refresh()} />
      )}
    </div>
  );
}
