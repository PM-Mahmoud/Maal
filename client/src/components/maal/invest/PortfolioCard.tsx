import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChartLine, ChartSpline, Info, Landmark, Plus } from "lucide-react";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { CATEGORY_PALETTE } from "../../../../../shared/category-colours.mjs";
import { fetchBenchmarks, RANGES, type Benchmarks, type Overview, type Range } from "./api";
import { InvestChart, type Line } from "./InvestChart";
import { AssetLogo } from "@/components/maal/AssetLogo";
import { MarketPill, Switch } from "./ui";
import { aud, ago, pct, signedCents, tone } from "./format";

const pal = (k: string) => (CATEGORY_PALETTE as Readonly<Record<string, readonly string[]>>)[k][0];
const SERIES_COLOURS: Record<string, string> = {
  portfolio: "var(--mh-chart)",
  au: pal("Food & Dining"),
  sp500: pal("Housing"),
  nasdaq: pal("Education"),
  global: pal("Travel & Lifestyle"),
};

/** The member's investment accounts, in the page panel. */
export function AccountsCard({ data, loading, onAdd }: { data: Overview | null; loading: boolean; onAdd: () => void }) {
  return (
    <HomeCard label="Accounts" icon={Landmark} labelId="iv-accounts-label"
      fold={{ id: "invest-accounts", short: "Accounts", figure: data?.accounts.length || undefined, figureInBody: true, privateFigure: false, open: true }}>
      {loading && !data ? [0, 1].map((i) => <div key={i} className="mh-skel" style={{ height: 40, margin: "10px 0" }} />) : (
        <ul className="iv-accts">
          {data?.accounts.map((a) => (
            <li key={a.key} className="iv-acct">
              <AssetLogo symbol={null} institution={a.institution} kind="other" size={28} />
              <span className="iv-acct-main">
                <span className="iv-acct-name">{a.name}</span>
                <span className="iv-acct-sub">{a.manual && !a.updated_at ? "Manual" : ago(a.updated_at) || "Manual"}</span>
              </span>
              <span className="iv-acct-fig">
                <span className="mh-amount">{aud(a.value)}</span>
                {a.return_pct !== null && <span className="iv-acct-ret" data-tone={tone(a.return_pct)}>{pct(a.return_pct, true)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="iv-add-link" onClick={onAdd}><Plus aria-hidden />Add account</button>
    </HomeCard>
  );
}

/**
 * Portfolio (Figma 172:12501): ASX status, live balance estimate, total
 * balance + chart, and a compare-with-benchmarks view.
 */
export function PortfolioCard({ data, loading, range, onRange, live, onLive }: {
  data: Overview | null;
  loading: boolean;
  range: Range;
  onRange: (r: Range) => void;
  live: boolean;
  onLive: (v: boolean) => void;
}) {
  const [view, setView] = useState<"balance" | "compare">("balance");
  const [bench, setBench] = useState<Benchmarks | null>(null);
  const [benchError, setBenchError] = useState(false);
  const [growthOn, setGrowthOn] = useState(readGrowth);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(["nasdaq", "global"]));

  useEffect(() => {
    if (view !== "compare") return;
    const ctrl = new AbortController();
    setBenchError(false);
    fetchBenchmarks(range, ctrl.signal).then(setBench).catch((e) => { if (e.name !== "AbortError") setBenchError(true); });
    return () => ctrl.abort();
  }, [view, range]);

  // Growth: the gap between the balance and what was put in.
  const paid = growthOn ? data?.paid_in ?? null : null;
  const gap = paid && paid.value.length > 1 ? paid : null;
  const all = data?.range === "ALL";
  const valueLines: Line[] = useMemo(() => data ? [{
    key: "portfolio", label: "Balance", colour: SERIES_COLOURS.portfolio,
    points: (gap?.value ?? data.series).map((p) => ({ date: p.date, v: p.value })),
  }] : [], [data, gap]);
  const base = useMemo(() => gap ? {
    label: all ? "Paid in" : "Without growth", points: gap.base.map((p) => ({ date: p.date, v: p.value })),
  } : undefined, [gap, all]);
  const compareLines: Line[] = useMemo(() => (bench?.series || [])
    .filter((s) => s.key === "portfolio" || !hidden.has(s.key))
    .map((s) => ({ key: s.key, label: s.label, colour: SERIES_COLOURS[s.key] || pal("Other"), points: s.points.map((p) => ({ date: p.date, v: p.pct })) })),
  [bench, hidden]);

  const change = data?.change;
  const t = tone(change?.amount ?? null);

  return (
    <section className="mh-card iv-portfolio" aria-labelledby="iv-portfolio-label">
      <div className="mh-card-head">
        <h2 className="mh-card-label" id="iv-portfolio-label">Portfolio</h2>
        <div className="mh-card-actions">
          <div className="iv-seg" role="group" aria-label="Chart view">
            <button type="button" aria-pressed={view === "balance"} onClick={() => setView("balance")} title="Balance" aria-label="Show balance"><ChartLine aria-hidden /></button>
            <button type="button" aria-pressed={view === "compare"} onClick={() => setView("compare")} title="Compare with benchmarks" aria-label="Compare with benchmarks"><ChartSpline aria-hidden /></button>
          </div>
          <AskSparkButton label="Ask HelloMaal about your portfolio" question="How has my investment portfolio performed recently, and how does it compare with the broader market?" />
        </div>
      </div>
      <div className="iv-port-body">
        <div className="iv-port-main">
          <div className="iv-port-top">
            {data && <MarketPill label={data.market.label} open={data.market.open} />}
            <Switch id="iv-live" label="Live balance estimate" checked={live} onChange={onLive} />
          </div>
          {view === "balance" ? (
            <>
              <div className="iv-total">
                <p className="iv-total-label">
                  Total balance
                  <span className="iv-info" tabIndex={0} role="button" aria-describedby="iv-total-help"><Info aria-hidden /><span className="sr-only">About this figure</span></span>
                  <span id="iv-total-help" role="tooltip" className="iv-info-tip">
                    {live
                      ? "Live estimate: units × the latest ASX price where one is available. Other holdings use their last recorded value."
                      : "The last recorded value of your investments. Turn on the live estimate for intraday ASX prices."}
                  </span>
                </p>
                <div className="iv-total-row">
                  {loading && !data ? <div className="mh-skel" style={{ width: 180, height: 44 }} /> : (
                    <p className="iv-big mh-amount">{aud(data?.total ?? 0)}</p>
                  )}
                  {paid && all ? (
                    <p className="iv-delta" data-tone={tone(paid.growth)}>
                      <span className="mh-amount">{paid.growth < 0 ? "−" : "+"}{aud(Math.abs(paid.growth))}{paid.pct !== null ? ` (${pct(paid.pct, true)})` : ""}</span>
                      {" "}on <span className="mh-amount">{aud(paid.amount)}</span> paid in
                      {paid.missing > 0 && <span className="iv-left-out">{paid.missing} holding{paid.missing === 1 ? "" : "s"} left out</span>}
                    </p>
                  ) : change && data && data.series.length > 1 && (
                    <p className="iv-delta" data-tone={t}>
                      <span className="mh-amount">{signedCents(change.amount)}{change.pct !== null ? ` (${pct(change.pct, true)})` : ""}</span>
                      {" "}{rangeWords(range)}{change.holdings_changed ? ", not counting holdings added or removed" : ""}
                    </p>
                  )}
                </div>
              </div>
              {data && data.series.length < 2 ? (
                // One day of values cannot draw a line: a short note instead of an empty chart box.
                <p className="iv-note iv-history-note">Your chart starts after a second day of values.</p>
              ) : (
                <InvestChart mode="value" lines={valueLines} base={base} label="Investments balance" height={210}
                  emptyMessage="Loading your balance history…" />
              )}
            </>
          ) : (
            <>
              <div className="iv-chips" role="group" aria-label="Benchmarks">
                {(bench?.series || placeholderSeries()).map((s) => {
                  const on = s.key === "portfolio" || !hidden.has(s.key);
                  const tn = tone(s.change_pct);
                  return (
                    <button key={s.key} type="button" className="iv-chip" aria-pressed={on} disabled={s.key === "portfolio"}
                      title={s.tracks || undefined}
                      onClick={() => setHidden((h) => { const n = new Set(h); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}>
                      <span className="iv-chip-name"><i style={{ background: SERIES_COLOURS[s.key] }} aria-hidden />{s.label}</span>
                      <span className="iv-chip-val" data-tone={tn}>
                        {pct(s.change_pct, true)}
                        {tn === "up" && <ArrowUpRight aria-hidden />}{tn === "down" && <ArrowDownRight aria-hidden />}
                      </span>
                    </button>
                  );
                })}
              </div>
              {benchError ? <p className="mh-empty">Benchmark returns could not be loaded. Try again shortly.</p> : (
                <InvestChart mode="compare" lines={compareLines} label="Return compared with benchmarks" height={230}
                  emptyMessage={bench ? "Not enough history to compare yet." : "Loading benchmarks…"} />
              )}
              <p className="iv-note">Benchmarks are US-dollar funds, before currency moves. Past performance is not a reliable indicator of future performance.</p>
            </>
          )}
          <div className="iv-range-row">
            <div className="iv-ranges" role="group" aria-label="Chart range">
              {RANGES.map((r) => (
                <button key={r} type="button" aria-pressed={range === r} onClick={() => onRange(r)}>{r === "ALL" ? "All" : r}</button>
              ))}
            </div>
            {view === "balance" && data?.paid_in && (
              <button type="button" className="iv-growth" aria-pressed={growthOn} onClick={() => { setGrowthOn(!growthOn); saveGrowth(!growthOn); }}>
                <i aria-hidden />{all ? "Paid in" : "Growth"}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function rangeWords(r: Range) {
  return { "1W": "past week", "1M": "past month", "3M": "past 3 months", "6M": "past 6 months", YTD: "this year", "1Y": "past year", ALL: "all time" }[r];
}

/** Growth shows on the chart unless the member turned it off on this device. */
const GROWTH_KEY = "maal.invest.growth";
function readGrowth() {
  try { return localStorage.getItem(GROWTH_KEY) !== "off"; } catch { return true; }
}
function saveGrowth(on: boolean) {
  try { if (on) localStorage.removeItem(GROWTH_KEY); else localStorage.setItem(GROWTH_KEY, "off"); } catch { /* storage is off */ }
}

function placeholderSeries() {
  return [
    { key: "portfolio", label: "Your portfolio", tracks: null, change_pct: null },
    { key: "au", label: "Australian shares", tracks: null, change_pct: null },
    { key: "sp500", label: "S&P 500", tracks: null, change_pct: null },
  ];
}
