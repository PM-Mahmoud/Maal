import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarDays, ChevronDown, LineChart, Settings } from "lucide-react";
import { isoDay, monthCumulative, shiftMonth } from "../../../../../../shared/spending-overview.mjs";
import { usualMonth } from "../../../../../../shared/usual-month.mjs";
import { ChartBead } from "@/components/maal/home/ChartTip";
import { AskSparkButton, HomeCard } from "@/components/maal/home/HomeCard";
import { aud, audCompact } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import type { SpendTxn } from "./useSpendingData";

const W = 1000;
const H = 220;
const PAD_TOP = 14;

const monthLabel = (y: number, m: number) => new Date(y, m, 1).toLocaleDateString("en-AU", { month: "long" });

/**
 * "Spend this month": big total, cumulative line for this month against a
 * dashed line for a usual month (or a chosen earlier one), an optional dashed budget line,
 * and a toggle to a calendar of each day's spend.
 */
export function SpendThisMonthCard({
  transactions, excluded, budget, loading, error, today,
}: {
  transactions: SpendTxn[];
  excluded: string[] | undefined;
  budget: number;
  loading: boolean;
  error?: boolean;
  today: Date;
}) {
  const [view, setView] = useState<"chart" | "calendar">("chart");
  const [chosen, setCompareBack] = useState(0); // months back; 0 is the usual month
  const privacy = usePrivacy();
  const year = today.getFullYear();
  const month = today.getMonth();
  const current = useMemo(() => monthCumulative(transactions, year, month, excluded, today), [transactions, year, month, excluded, today]);
  // The usual month needs one full month on record; until then, last month.
  const usual = useMemo(() => usualMonth(transactions, today, excluded), [transactions, today, excluded]);
  const compareBack = chosen === 0 && !usual ? 1 : chosen;
  const cmpYm = shiftMonth(year, month, compareBack);
  const past = useMemo(
    () => monthCumulative(transactions, cmpYm.year, cmpYm.month, excluded, today),
    [transactions, cmpYm.year, cmpYm.month, excluded, today],
  );
  const name = monthLabel(year, month);
  const onUsual = compareBack === 0 && usual;
  const compare = onUsual ? usual.cumulative : past.cumulative;
  const cmpName = onUsual ? "Usual" : monthLabel(cmpYm.year, cmpYm.month);
  const empty = !loading && !error && transactions.length === 0;

  return (
    <HomeCard label={`Spent in ${name}`} labelId="so-spend-label" className="so-spend"
      actions={<>
        <button type="button" className="sp-iconbtn" aria-pressed={view === "chart"} onClick={() => setView("chart")} aria-label="Show chart" title="Chart"><LineChart aria-hidden /></button>
        <button type="button" className="sp-iconbtn" aria-pressed={view === "calendar"} onClick={() => setView("calendar")} aria-label="Show calendar" title="Calendar"><CalendarDays aria-hidden /></button>
        <AskSparkButton label="Ask HelloMaal about this month's spending"
          question={`How is my spending tracking in ${name} compared with ${onUsual ? "my usual month" : cmpName}? Anything I should watch?`} />
        <Link to="/app/spending/categories" search={{ view: "settings" }} className="sp-iconbtn" aria-label="Spending settings" title="Spending settings"><Settings aria-hidden /></Link>
      </>}>
      <div className="so-spend-top">
        <div>
          {loading ? <div className="mh-skel" style={{ width: 120, height: 38 }} /> : (
            <p className={error ? "sp-num-xl" : "sp-num-xl mh-amount"}>{error ? "—" : aud(current.total)}</p>
          )}
          {onUsual && !loading && !error && Math.round(usual.difference) !== 0 && (
            <p className="so-usual" data-tone={usual.difference < 0 ? "good" : undefined}>
              <span className="mh-amount">{aud(Math.abs(usual.difference))}</span> {usual.difference < 0 ? "under" : "over"} usual
            </p>
          )}
          {view === "chart" && !empty && (
            <p className="so-legend"><span><i className="so-dot" aria-hidden />{name}</span><span><i className="so-dash-key" aria-hidden />{cmpName}</span></p>
          )}
        </div>
        {view === "chart" && !empty && !error && (
          <label className="so-select">
            <span className="sr-only">Compare with</span>
            <select value={compareBack} onChange={(e) => setCompareBack(Number(e.target.value))}>
              {usual && <option value={0}>vs usual</option>}
              {[1, 2, 3].map((k) => {
                const ym = shiftMonth(year, month, k);
                return <option key={k} value={k}>vs {monthLabel(ym.year, ym.month)}</option>;
              })}
            </select>
            <ChevronDown aria-hidden />
          </label>
        )}
      </div>

      {error ? (
        <p className="mh-muted mh-small mt-4 mb-0">Your transactions couldn’t load right now. Try again shortly.</p>
      ) : empty ? (
        <p className="sp-muted sp-small mt-4 mb-0">No spending yet this month. Your chart fills in as transactions come in.</p>
      ) : view === "chart" ? (
        <SpendChart current={current.cumulative} compare={compare} compareName={cmpName} year={year} month={month} budget={budget}
          loading={loading} privacy={privacy} label={`Cumulative spending in ${name} compared with ${onUsual ? "your usual month" : cmpName}`} />
      ) : (
        <MonthCalendar daily={current.daily} year={year} month={month} today={today} privacy={privacy} />
      )}
    </HomeCard>
  );
}

function SpendChart({ current, compare, compareName, year, month, budget, loading, privacy, label }: {
  current: Array<number | null>;
  compare: Array<number | null>;
  compareName: string;
  year: number;
  month: number;
  budget: number;
  loading: boolean;
  privacy: boolean;
  label: string;
}) {
  const gid = useId().replace(/:/g, "");
  const days = current.length;
  const plot = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null); // index of the day
  const geo = useMemo(() => {
    const vals = [...current, ...compare].filter((v): v is number => v !== null);
    const max = Math.max(1, ...vals, budget > 0 ? budget : 0) * 1.08;
    const x = (i: number, n: number) => (n <= 1 ? 0 : (i / (n - 1)) * W);
    const y = (v: number) => PAD_TOP + (1 - v / max) * (H - PAD_TOP - 4);
    const path = (series: Array<number | null>, n: number) => {
      let d = "";
      series.forEach((v, i) => { if (v !== null) d += `${d ? "L" : "M"}${x(i, n).toFixed(1)},${y(v).toFixed(1)} `; });
      return d.trim();
    };
    const lastIdx = (series: Array<number | null>) => {
      for (let i = series.length - 1; i >= 0; i--) if (series[i] !== null) return i;
      return -1;
    };
    const ci = lastIdx(current);
    const cmpi = lastIdx(compare);
    const line = path(current, days);
    const area = ci > 0 ? `${line} L${x(ci, days).toFixed(1)},${H} L0,${H} Z` : "";
    return {
      y, last: ci,
      line, area,
      cmp: path(compare, compare.length),
      budgetY: budget > 0 ? y(budget) : null,
      dot: ci >= 0 ? { left: (x(ci, days) / W) * 100, top: (y(current[ci] as number) / H) * 100 } : null,
      cmpDot: cmpi >= 0 ? { left: (x(cmpi, compare.length) / W) * 100, top: (y(compare[cmpi] as number) / H) * 100 } : null,
    };
  }, [current, compare, budget, days]);

  const ticks = [1, 8, 15, 22, 29].filter((d) => d <= days);

  // A tapped read-out stays until the next tap outside the chart.
  const reading = hover !== null;
  useEffect(() => {
    if (!reading) return;
    const away = (e: globalThis.PointerEvent) => { if (!plot.current?.contains(e.target as Node)) setHover(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [reading]);

  if (loading) return <div className="mh-skel mt-4" style={{ height: H }} />;
  const spentNow = [...current].reverse().find((v) => v !== null) ?? 0;

  function onMove(e: PointerEvent<HTMLDivElement>) {
    if (privacy || geo.last < 0 || !plot.current) return; // no read-out while amounts are hidden
    const box = plot.current.getBoundingClientRect();
    const day = Math.round(((e.clientX - box.left) / box.width) * (days - 1));
    setHover(Math.min(geo.last, Math.max(0, day)));
  }
  const at = privacy || hover === null ? null : Math.min(hover, geo.last);
  const then = at === null ? null : compare[Math.min(at, compare.length - 1)] ?? null;

  return (
    <figure className="so-chart" data-reading={at !== null} style={{ height: H + 26 }}>
      <div ref={plot} className="so-plot" style={{ height: H }} onPointerMove={onMove} onPointerDown={onMove}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
          aria-label={privacy ? `${label}: amounts hidden` : `${label}: ${aud(spentNow)} so far`}>
          <defs>
            <linearGradient id={`so-fill-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" style={{ stopColor: "var(--mh-chart)", stopOpacity: 0.22 }} />
              <stop offset="100%" style={{ stopColor: "var(--mh-chart)", stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          {geo.budgetY !== null && (
            <line x1="0" x2={W} y1={geo.budgetY} y2={geo.budgetY} className="so-budget-line" vectorEffect="non-scaling-stroke" />
          )}
          {geo.cmp && <path d={geo.cmp} className="so-cmp-line" vectorEffect="non-scaling-stroke" />}
          {geo.area && <path d={geo.area} className="so-area" fill={`url(#so-fill-${gid})`} />}
          {geo.line && <path d={geo.line} className="so-cur-line" vectorEffect="non-scaling-stroke" />}
        </svg>
        {geo.budgetY !== null && (
          <span className="so-budget-tag mh-amount" style={{ top: `${(geo.budgetY / H) * 100}%` }}>{audCompact(budget)} budget</span>
        )}
        {geo.cmpDot && <i className="so-end so-end--cmp" style={{ left: `${geo.cmpDot.left}%`, top: `${geo.cmpDot.top}%` }} aria-hidden />}
        {at !== null && (
          <ChartBead left={`${(at / Math.max(1, days - 1)) * 100}%`} fraction={at / Math.max(1, days - 1)} top={geo.y(current[at] ?? 0)}
            date={isoDay(new Date(year, month, at + 1))} value={aud(current[at] ?? 0)}
            note={then === null ? undefined : { label: compareName, value: aud(then) }} />
        )}
        {geo.dot && at === null && <i className="so-end" style={{ left: `${geo.dot.left}%`, top: `${geo.dot.top}%` }} aria-hidden />}
      </div>
      <div className="so-xaxis" aria-hidden>
        {ticks.map((d) => (
          <span key={d} style={{ left: `${((d - 1) / Math.max(1, days - 1)) * 100}%` }}>{d}</span>
        ))}
      </div>
    </figure>
  );
}

function MonthCalendar({ daily, year, month, today, privacy }: {
  daily: Array<number | null>;
  year: number;
  month: number;
  today: Date;
  privacy: boolean;
}) {
  const name = monthLabel(year, month);
  const isCurrent = today.getFullYear() === year && today.getMonth() === month;
  return (
    <div className="mh-cal so-cal" role="list" aria-label={`Daily spending in ${name}`}>
      {daily.map((v, i) => {
        const day = i + 1;
        const isToday = isCurrent && day === today.getDate();
        const future = v === null;
        return (
          <div key={day} role="listitem" className="mh-day" data-today={isToday} data-future={future} data-past={!future && !isToday}>
            <span>{day}<span className="sr-only"> {name}{future ? ", upcoming" : ""}</span></span>
            <b className={future ? undefined : "mh-amount"} aria-hidden={future || privacy || undefined}>
              {future ? "–" : (v ?? 0) >= 1000 ? audCompact(v ?? 0) : aud(v ?? 0)}
            </b>
          </div>
        );
      })}
    </div>
  );
}
