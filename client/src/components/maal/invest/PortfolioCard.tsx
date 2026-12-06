import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChartLine, ChartSpline, ChevronLeft, ChevronRight, Info, Plus } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { AskSparkButton } from "@/components/maal/home/HomeCard";
import { CATEGORY_PALETTE } from "../../../../../shared/category-colours.mjs";
import { fetchBenchmarks, RANGES, type Benchmarks, type Overview, type Range } from "./api";
import { InvestChart, type Line } from "./InvestChart";
import { Toggle } from "./Toggle";
import { aud, ago, pct, signedCents, tone } from "./format";

const pal = (k: string) => (CATEGORY_PALETTE as Readonly<Record<string, readonly string[]>>)[k][0];
const SERIES_COLOURS: Record<string, string> = {
  portfolio: pal("Income"),
  au: pal("Food & Dining"),
  sp500: pal("Housing"),
  nasdaq: pal("Education"),
  global: pal("Travel & Lifestyle"),
};

/**
 * Portfolio card (HEL-142): accounts rail, ASX status, live balance estimate,
 * total balance + area chart, and a compare-vs-benchmarks mode.
 */
export function PortfolioCard({ data, loading, range, onRange, live, onLive, onAdd }: {
  data: Overview | null;
  loading: boolean;
  range: Range;
  onRange: (r: Range) => void;
  live: boolean;
  onLive: (v: boolean) => void;
  onAdd: () => void;
}) {
  const [view, setView] = useState<"balance" | "compare">("balance");
  const [railOpen, setRailOpen] = useState(true);
  const [bench, setBench] = useState<Benchmarks | null>(null);
  const [benchError, setBenchError] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(["nasdaq", "global"]));

  useEffect(() => {
    if (view !== "compare") return;
    const ctrl = new AbortController();
    setBenchError(false);
    fetchBenchmarks(range, ctrl.signal).then(setBench).catch((e) => { if (e.name !== "AbortError") setBenchError(true); });
    return () => ctrl.abort();
  }, [view, range]);

  const valueLines: Line[] = useMemo(() => data ? [{
    key: "portfolio", label: "Balance", colour: SERIES_COLOURS.portfolio,
    points: data.series.map((p) => ({ date: p.date, v: p.value })),
  }] : [], [data]);
  const compareLines: Line[] = useMemo(() => (bench?.series || [])
    .filter((s) => s.key === "portfolio" || !hidden.has(s.key))
    .map((s) => ({ key: s.key, label: s.label, colour: SERIES_COLOURS[s.key] || pal("Other"), points: s.points.map((p) => ({ date: p.date, v: p.pct })) })),
  [bench, hidden]);

  const change = data?.change;
  const t = tone(change?.amount ?? null);

  return (
    <section className="mh-card iv-portfolio" aria-labelledby="iv-portfolio-label">
      <div className="mh-card-head">
        <h2 className="mh-card-label m-0 font-normal" id="iv-portfolio-label">Portfolio</h2>
        <div className="mh-card-actions">
          <div className="iv-seg" role="group" aria-label="Chart view">
            <button type="button" aria-pressed={view === "balance"} onClick={() => setView("balance")} title="Balance" aria-label="Show balance"><ChartLine aria-hidden /></button>
            <button type="button" aria-pressed={view === "compare"} onClick={() => setView("compare")} title="Compare with benchmarks" aria-label="Compare with benchmarks"><ChartSpline aria-hidden /></button>
          </div>
          <AskSparkButton label="Ask HelloMaal about your portfolio" question="How has my investment portfolio performed recently, and how does it compare with the broader market?" />
        </div>
      </div>
      <div className="iv-port-body" data-rail={railOpen ? "open" : "closed"}>
        <aside className="iv-rail" aria-label="Investment accounts">
          <div className="iv-rail-head">
            <span className="mh-card-label">Accounts</span>
            <button type="button" className="iv-icon-btn iv-rail-toggle" onClick={() => setRailOpen((o) => !o)}
              aria-label={railOpen ? "Hide accounts" : "Show accounts"} aria-expanded={railOpen}>
              {railOpen ? <ChevronLeft aria-hidden /> : <ChevronRight aria-hidden />}
            </button>
          </div>
          {railOpen && (
            <div className="iv-rail-list">
              <p className="iv-rail-group">Investments</p>
              {loading && !data ? [0, 1].map((i) => <div key={i} className="mh-skel" style={{ height: 44, margin: "8px 0" }} />) : (
                <ul>
                  {data?.accounts.map((a) => (
                    <li key={a.key} className="iv-acct">
                      {a.institution ? <InstitutionLogo name={a.institution} size={32} /> : <span className="iv-mono" data-kind="crypto" style={{ width: 32, height: 32 }}>{a.name.charAt(0)}</span>}
                      <span className="iv-acct-main">
                        <span className="iv-acct-name">{a.name}</span>
                        <span className="iv-acct-sub"><i className="iv-live-dot" aria-hidden />{ago(a.updated_at) || `${a.holdings} holding${a.holdings === 1 ? "" : "s"}`}</span>
                      </span>
                      <span className="iv-acct-fig">
                        <span className="mh-amount">{aud(a.value)}</span>
                        {a.return_pct !== null && <span className="iv-acct-ret" data-tone={tone(a.return_pct)}>{pct(a.return_pct, true)}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <button type="button" className="iv-add-link" onClick={onAdd}><Plus aria-hidden /> Add a holding</button>
            </div>
          )}
        </aside>
        <div className="iv-port-main">
          <div className="iv-port-top">
            {data && (
              <span className="iv-market" data-open={data.market.open ? "true" : "false"}>
                <i aria-hidden />{data.market.label}
              </span>
            )}
            <Toggle id="iv-live" label="Live balance estimate" checked={live} onChange={onLive} />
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
                      : "The last recorded value of your connected and manual investments. Turn on the live estimate for intraday prices."}
                  </span>
                </p>
                {loading && !data ? <div className="mh-skel" style={{ width: 160, height: 40 }} /> : (
                  <p className="mh-big mh-amount">{aud(data?.total ?? 0)}</p>
                )}
                {change && data && data.series.length > 1 && (
                  <p className="mh-delta mh-amount" data-tone={t}>
                    {signedCents(change.amount)}{change.pct !== null ? ` (${pct(change.pct)})` : ""} <span className="mh-muted">{rangeWords(range)}</span>
                  </p>
                )}
              </div>
              <InvestChart mode="value" lines={valueLines} label="Investments balance" height={230}
                emptyMessage="Your balance history fills in as HelloMaal records daily values." />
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
                <InvestChart mode="compare" lines={compareLines} label="Return compared with benchmarks" height={250}
                  emptyMessage={bench ? "Not enough history to compare yet." : "Loading benchmarks…"} />
              )}
              <p className="iv-footnote">Benchmarks use exchange-traded funds that track each market, priced in USD, so returns exclude currency moves. Past performance is not a reliable indicator of future performance.</p>
            </>
          )}
          <div className="mh-ranges" role="group" aria-label="Chart range">
            {RANGES.map((r) => (
              <button key={r} type="button" className="mh-range" aria-pressed={range === r} onClick={() => onRange(r)}>{r}</button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function rangeWords(r: Range) {
  return { "1W": "past week", "1M": "past month", "3M": "past 3 months", "6M": "past 6 months", YTD: "this year", "1Y": "past year" }[r];
}

function placeholderSeries() {
  return [
    { key: "portfolio", label: "Your portfolio", tracks: null, change_pct: null },
    { key: "au", label: "Australian shares", tracks: null, change_pct: null },
    { key: "sp500", label: "S&P 500", tracks: null, change_pct: null },
  ];
}
