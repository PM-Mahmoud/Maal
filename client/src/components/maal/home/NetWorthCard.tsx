import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import {
  CalendarDays, ChartLine, ChartNoAxesColumn, ChevronRight, Eye, EyeOff, Filter, LayoutGrid, List, MoreVertical,
  Plus, RefreshCw, Settings, TrendingDown, TrendingUp,
} from "lucide-react";
import type { Snapshot } from "@/lib/snapshots";
import {
  changeTone, filteredSeries, filteredTotals, isPartialSelection, seriesChange, sliceSeries,
  type HomeAccount, type HomeRange, type SeriesPoint,
} from "../../../../../shared/home-accounts.mjs";
import { openAddAccount } from "../accounts/api";
import { AreaChart } from "./AreaChart";
import { AccountFilter } from "./AccountFilter";
import { AskSparkButton } from "./HomeCard";
import { aud, rangePhrase, signedWhole } from "./format";
import {
  setAccountFilter, setGraphHidden, setIncludeInvestments, setPrivacy, setStartDate,
  useAccountFilter, useGraphHidden, useIncludeInvestments, usePrivacy, useStartDate,
} from "./prefs";

/** Where "Add account" goes: manual accounts today, bank connections are coming. */
export const CONNECT_PATH = "/app/accounts/connect";

const RANGES: HomeRange[] = ["1W", "1M", "3M", "YTD", "ALL"];
type Mode = "net" | "assets" | "debt";
const MODES: { id: Mode; label: string }[] = [
  { id: "net", label: "Net worth" }, { id: "assets", label: "Assets" }, { id: "debt", label: "Debt" },
];
export type AccountsView = "institution" | "type";

/**
 * Net worth card (Figma 109:31 Overview, 112:392 Accounts, menu 130:6109).
 * Overview: Net worth / Assets / Debt switch, YTD chart, Include investments,
 * Add account. Accounts tab: the same card with the list/grid view switch.
 */
export function NetWorthCard({
  accounts, snapshots, loading, error, onRefresh, variant = "overview", view, onViewChange, order,
}: {
  accounts: HomeAccount[];
  snapshots: Snapshot[];
  loading: boolean;
  error?: boolean;
  onRefresh: () => void;
  variant?: "overview" | "accounts";
  view?: AccountsView;
  onViewChange?: (view: AccountsView) => void;
  order?: number;
}) {
  const [range, setRange] = useState<HomeRange>("YTD");
  const [mode, setMode] = useState<Mode>("net");
  const [menuOpen, setMenuOpen] = useState(false);
  const [pop, setPop] = useState<null | "filter" | "start">(null);
  const privacy = usePrivacy();
  const graphHidden = useGraphHidden();
  const storedFilter = useAccountFilter();
  const includeInvestments = useIncludeInvestments();
  const startDate = useStartDate();

  // Drop ids for accounts that no longer exist; an empty result means "all".
  const selected = useMemo(() => {
    if (!storedFilter) return null;
    const known = storedFilter.filter((id) => accounts.some((a) => a.id === id));
    return known.length ? known : null;
  }, [storedFilter, accounts]);
  const filtered = isPartialSelection(accounts, selected);
  const effectiveMode: Mode = filtered ? "net" : mode;

  const historyKey = filtered
    ? accounts.filter((account) => selected?.includes(account.id)).map((account) => account.historyKey).sort().join("|")
    : "";
  const [history, setHistory] = useState<{ key: string; points: SeriesPoint[]; failed: boolean } | null>(null);
  useEffect(() => {
    if (!historyKey) return;
    const controller = new AbortController();
    fetch("/api/v1/snapshots/accounts", {
      method: "POST", credentials: "include", signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account_keys: historyKey.split("|") }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Account history is unavailable");
        const points = await response.json() as SeriesPoint[];
        if (!Array.isArray(points)) throw new Error("Account history is unavailable");
        if (!controller.signal.aborted) setHistory({ key: historyKey, points, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ key: historyKey, points: [], failed: true });
      });
    return () => controller.abort();
  }, [historyKey]);
  const selectedHistory = history?.key === historyKey ? history : null;

  const totals = useMemo(() => filteredTotals(accounts, selected), [accounts, selected]);
  // "Include investments" only applies to the all-accounts net worth view.
  const dropInvestments = !includeInvestments && !filtered && effectiveMode === "net";
  const headline = effectiveMode === "assets" ? totals.cash + totals.investments + totals.super + totals.other
    : effectiveMode === "debt" ? totals.debts
    : totals.netWorth - (dropInvestments ? totals.investments : 0);

  // Debt shows as money owed; net worth is below zero when debts outweigh assets.
  const minus = headline < 0 || (effectiveMode === "debt" && headline > 0) ? "−" : "";

  const series = useMemo(() => {
    let s: SeriesPoint[];
    if (effectiveMode === "assets") s = snapshots.map((x) => ({ date: x.date, value: Number(x.assets) || 0 }));
    else if (effectiveMode === "debt") s = snapshots.map((x) => ({ date: x.date, value: Number(x.debts) || 0 }));
    else if (dropInvestments) s = snapshots.map((x) => ({ date: x.date, value: (Number(x.netWorth) || 0) - (Number(x.investments) || 0) }));
    else s = filteredSeries(snapshots, accounts, selected, selectedHistory?.points);
    return startDate ? s.filter((p) => String(p.date).slice(0, 10) >= startDate) : s;
  }, [effectiveMode, dropInvestments, snapshots, accounts, selected, selectedHistory, startDate]);

  const visible = useMemo(() => {
    const s = sliceSeries(series, range);
    // Keep the chart's end point on the live figure (all-account views).
    if (!filtered && s.length) s[s.length - 1] = { ...s[s.length - 1], value: headline };
    return s;
  }, [series, range, headline, filtered]);
  const { change, pct } = seriesChange(visible);
  const tone = changeTone(change, { favourable: effectiveMode === "debt" ? "down" : "up" });
  const hasAccounts = accounts.length > 0;
  const Trend = change < 0 ? TrendingDown : TrendingUp;
  const modeLabel = MODES.find((m) => m.id === effectiveMode)?.label ?? "Net worth";

  const openPop = (which: "filter" | "start") => { setMenuOpen(false); setTimeout(() => setPop(which), 0); };

  return (
    <section className="mh-card" aria-labelledby={`hp-nw-label-${variant}`} style={order ? ({ "--o": order } as React.CSSProperties) : undefined}>
      <Popover.Root open={pop !== null} onOpenChange={(o) => { if (!o) setPop(null); }}>
        <div className="mh-card-head">
          <Link to="/app" search={{ tab: "accounts" }} className="mh-card-label" id={`hp-nw-label-${variant}`}>
            Net worth{filtered ? " · filtered" : ""}<ChevronRight aria-hidden />
          </Link>
          <Popover.Anchor asChild>
            <div className="mh-card-actions">
              {/* Privacy status cue (Figma page 35): a jade eye-off icon, never a coloured dot. */}
              {privacy && <EyeOff className="mh-privacy-cue" aria-label="Amounts hidden" role="img" />}
              {variant === "accounts" && onViewChange && (
                <div className="hp-row" role="group" aria-label="Group accounts" style={{ gap: 6 }}>
                  <button type="button" className="hp-iconbtn" aria-pressed={view === "institution"} aria-label="Group by institution"
                    title="Group by institution" onClick={() => onViewChange("institution")}><List aria-hidden /></button>
                  <button type="button" className="hp-iconbtn" aria-pressed={view === "type"} aria-label="Group by type"
                    title="Group by type" onClick={() => onViewChange("type")}><LayoutGrid aria-hidden /></button>
                </div>
              )}
              <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
                <DropdownMenu.Trigger asChild>
                  <button type="button" className="mh-dots" aria-label="Net worth options">
                    <MoreVertical aria-hidden />
                  </button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" sideOffset={8} className="mh mh-menu hp-menu">
                    <DropdownMenu.Item className="mh-menu-item" onSelect={() => openAddAccount()}>
                      <Plus aria-hidden /> Add accounts
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className="mh-menu-item" onSelect={onRefresh}>
                      <RefreshCw aria-hidden /> Refresh balances
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className="mh-menu-item" onSelect={() => setPrivacy(!privacy)}>
                      {privacy ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                      {privacy ? "Show amounts" : "Hide amounts"}
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className="mh-menu-item" onSelect={() => setGraphHidden(!graphHidden)}>
                      {graphHidden ? <ChartLine aria-hidden /> : <ChartNoAxesColumn aria-hidden />}
                      {graphHidden ? "Show graph" : "Hide graph"}
                    </DropdownMenu.Item>
                    <DropdownMenu.Separator className="hp-menu-sep" />
                    <DropdownMenu.Item className="mh-menu-item" disabled={!hasAccounts} onSelect={() => openPop("start")}>
                      <CalendarDays aria-hidden /> Change start date
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className="mh-menu-item" disabled={!hasAccounts} onSelect={() => openPop("filter")}>
                      <Filter aria-hidden /> Filter accounts
                    </DropdownMenu.Item>
                    <DropdownMenu.Item className="mh-menu-item" asChild>
                      <Link to="/app" search={{ tab: "accounts" }}><Settings aria-hidden /> Manage accounts</Link>
                    </DropdownMenu.Item>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
              <AskSparkButton label={`Ask HelloMaal about ${modeLabel.toLowerCase()}`}
                question={`Explain how my ${modeLabel.toLowerCase()} has changed recently and what's driving it.`}
                context={hasAccounts ? {
                  label: modeLabel,
                  value: `${minus}${aud(Math.abs(headline))}`,
                  note: visible.length > 1 ? `${signedWhole(change)}${pct === null ? "" : ` (${Math.abs(pct).toFixed(1)}%)`} ${startDate && range === "ALL" ? "since your start date" : rangePhrase(range)}` : undefined,
                } : undefined} />
            </div>
          </Popover.Anchor>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={8} className={`mh mh-menu ${pop === "filter" ? "mh-filter" : "hp-startdate"}`}
              onOpenAutoFocus={(e) => { if (pop === "filter") e.preventDefault(); }}>
              {pop === "filter" ? (
                <AccountFilter
                  accounts={accounts}
                  selected={selected}
                  onApply={(ids) => { setAccountFilter(ids); setPop(null); }}
                  onClear={() => { setAccountFilter(null); setPop(null); }}
                />
              ) : (
                <StartDateForm current={startDate} earliest={snapshots[0]?.date}
                  onApply={(d) => { setStartDate(d); setRange("ALL"); setPop(null); }}
                  onClear={() => { setStartDate(null); setPop(null); }} />
              )}
            </Popover.Content>
          </Popover.Portal>
        </div>
      </Popover.Root>

      <div className="mh-card-body">
        <div className="hp-nw-top">
          <div className="hp-stack hp-gap4">
            {loading && !hasAccounts ? (
              <>
                <div className="mh-skel" style={{ width: 160, height: 36 }} />
                <div className="mh-skel" style={{ width: 180, height: 18 }} />
              </>
            ) : error && !hasAccounts ? (
              <>
                <p className="hp-num-l">—</p>
                <p className="hp-change m-0" data-tone="flat">
                  Balances couldn’t load. <button type="button" className="hp-link hp-link--u" onClick={onRefresh} style={{ fontSize: 13, minHeight: 0 }}>Try again</button>
                </p>
              </>
            ) : (
              // Privacy mode blurs the figure AND its change; both carry .mh-amount.
              <>
                <p className="hp-num-l mh-amount" aria-live="polite">
                  {minus}{aud(Math.abs(headline))}
                </p>
                {visible.length > 1 ? (
                  <p className="hp-change m-0" data-tone={tone}>
                    <Trend aria-hidden />
                    <span className="mh-amount">{signedWhole(change)}{pct === null ? "" : ` (${Math.abs(pct).toFixed(1)}%)`}</span>
                    <span>{startDate && range === "ALL" ? "since your start date" : rangePhrase(range)}</span>
                  </p>
                ) : (
                  <p className="hp-change m-0" data-tone="flat">{hasAccounts ? "Your change shows once there’s a few days of history." : "Add an account to start tracking."}</p>
                )}
                {privacy && <p className="sr-only">{modeLabel} hidden while privacy mode is on.</p>}
              </>
            )}
          </div>
          {!filtered && hasAccounts && (
            <div className="hp-seg" role="group" aria-label="Show">
              {MODES.map((m) => (
                <button key={m.id} type="button" aria-pressed={effectiveMode === m.id} onClick={() => setMode(m.id)}>{m.label}</button>
              ))}
            </div>
          )}
        </div>

        {!graphHidden && (
          <>
            <AreaChart axis={false} grid={false} height={190}
              label={filtered ? "Net worth for selected accounts" : modeLabel}
              points={visible}
              emptyMessage={
                filtered && !selectedHistory ? "Loading account history…"
                  : selectedHistory?.failed ? "Couldn’t load account history."
                  : loading && !hasAccounts ? "Loading your balances…"
                  : error && !hasAccounts ? "Your graph shows once your balances load."
                  : hasAccounts ? "HelloMaal records your balances once a day. Your graph fills in over the next few days."
                  : "Add an account to start tracking your net worth here."
              }
            />
            <div className="hp-ranges" role="group" aria-label="Chart range">
              {RANGES.map((r) => (
                <button key={r} type="button" className="hp-range" aria-pressed={range === r} onClick={() => setRange(r)}>{r}</button>
              ))}
            </div>
            {filtered && (
              <p className="hp-small hp-muted" style={{ margin: "-6px 0 14px", textAlign: "center" }}>
                Showing {selected?.length} of {accounts.length} accounts. <button type="button" className="hp-link hp-link--u" style={{ fontSize: 13, minHeight: 0 }} onClick={() => setAccountFilter(null)}>Show all</button>
              </p>
            )}
          </>
        )}

        {variant === "overview" && !filtered && effectiveMode === "net" && totals.investments > 0 && (
          <div className="hp-include" style={graphHidden ? { marginTop: 16 } : undefined}>
            <div className="hp-stack" style={{ minWidth: 0 }}>
              <p className="hp-strong" id="hp-include-label">Include investments</p>
              <p className="hp-small">
                {privacy ? "Adds your portfolio to net worth" : `Adds your ${aud(totals.investments)} portfolio to net worth`}
              </p>
            </div>
            <span className="hp-spacer" />
            <button type="button" role="switch" className="hp-switch" aria-checked={includeInvestments}
              aria-labelledby="hp-include-label" onClick={() => setIncludeInvestments(!includeInvestments)} />
          </div>
        )}

        <Link to={CONNECT_PATH} className="hp-btn hp-btn--block" style={graphHidden && variant !== "overview" ? { marginTop: 16 } : undefined}>
          Add account
        </Link>
      </div>
    </section>
  );
}

function StartDateForm({ current, earliest, onApply, onClear }: {
  current: string | null;
  earliest?: string;
  onApply: (date: string) => void;
  onClear: () => void;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const [value, setValue] = useState(current ?? earliest?.slice(0, 10) ?? today);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (value) onApply(value); }} className="hp-stack hp-gap14">
      <p className="hp-title">Change start date</p>
      <label>
        Show your graph from
        <input type="date" value={value} max={today} min={earliest?.slice(0, 10)} onChange={(e) => setValue(e.target.value)} required />
      </label>
      <p className="hp-small hp-muted m-0">Your graph starts from this date. Earlier history is kept.</p>
      <div className="hp-row" style={{ justifyContent: "flex-end", gap: 12 }}>
        {current && <button type="button" className="hp-link hp-link--u" onClick={onClear}>Reset</button>}
        <button type="submit" className="hp-btn hp-btn--ink">Apply</button>
      </div>
    </form>
  );
}
