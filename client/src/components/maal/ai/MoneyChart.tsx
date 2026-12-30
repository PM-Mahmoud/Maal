import { useMemo, useState, useRef, useEffect, type PointerEvent, type ReactNode } from "react";
import { Info } from "lucide-react";
import type { WidgetSpec } from "@/lib/widgets.functions";
import { AreaChart } from "@/components/maal/home/AreaChart";
import { tipDate } from "@/components/maal/home/ChartTip";
import { aud } from "@/components/maal/home/format";
import { usePrivacy } from "@/components/maal/home/prefs";
import { Table } from "@/components/maal/WidgetRenderer";
import "./ai.css";

type Series = { label: string; points: number[] };

/** Charts that open with a headline figure (services/advisor-widgets.js sends one). */
export const isMoneyChart = (w: WidgetSpec) => typeof w.data?.figure === "string";

/**
 * One of the member's own figures as a chart: the answer in large type, the
 * drawing, any gap in the data, and the same numbers as a table on request.
 * Every figure comes from the server.
 */
export function MoneyChart({ widget, action }: { widget: WidgetSpec; action?: ReactNode }) {
  const [table, setTable] = useState(false);
  const d = widget.data;
  return (
    <>
      <p className="ai-chart-figure mh-amount">{d.figure}</p>
      <p className="ai-chart-sub"><span className="mh-amount">{d.sub}</span></p>
      {table ? <div className="ai-chart-table"><Table data={d} /></div> : (
        <>
          {widget.type === "compare" && <CompareChart series={d.series} label={widget.title} />}
          {widget.type === "runway" && (
            <>
              <AreaChart axis={false} grid={false} straight height={96} label={widget.title}
                points={d.points.map((v: number, i: number) => ({ date: d.labels[i], value: v }))} />
              <Axis from={tipDate(d.labels[0])} to={tipDate(d.labels[d.labels.length - 1])} />
            </>
          )}
          {widget.type === "bars" && <ShareBars bars={d.bars} />}
          {widget.type === "list" && <Payments items={d.items} />}
        </>
      )}
      {d.note && <p className="ai-chart-note"><Info aria-hidden />{d.note}</p>}
      <div className="ai-chart-foot">
        {widget.type === "list" ? <span /> : (
          <button type="button" className="ai-text-btn" onClick={() => setTable((t) => !t)}>
            {table ? "View as chart" : "View as table"}
          </button>
        )}
        {action}
      </div>
    </>
  );
}

/** The two ends of the time scale. They give way to the tracker's label. */
const Axis = ({ from, to }: { from: string; to: string }) => <p className="ai-chart-axis" aria-hidden><span>{from}</span><span className="mh-amount">{to}</span></p>;

const W = 1000;
const H = 132;

/** Two months as running totals. The tracker names the day and both amounts under the plot. */
function CompareChart({ series, label }: { series: Series[]; label: string }) {
  const [now, before] = series;
  const privacy = usePrivacy();
  const wrap = useRef<HTMLDivElement>(null);
  const [day, setDay] = useState<number | null>(null);
  const days = Math.max(now.points.length, before.points.length);
  const geo = useMemo(() => {
    const max = Math.max(1, ...now.points, ...before.points) * 1.06;
    const x = (i: number) => (i / Math.max(1, days - 1)) * W;
    const y = (v: number) => 6 + (1 - v / max) * (H - 8);
    const path = (p: number[]) => p.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return { y, now: path(now.points), before: path(before.points) };
  }, [now, before, days]);

  // A tapped read-out stays until the next tap elsewhere, as in AreaChart.
  const open = day !== null;
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setDay(null); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function onMove(e: PointerEvent<HTMLDivElement>) {
    if (privacy || !wrap.current) return;
    const r = wrap.current.getBoundingClientRect();
    setDay(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (days - 1)));
  }

  const last = now.points.length - 1;
  const at = privacy ? null : day;
  const f = (i: number) => i / Math.max(1, days - 1);
  const summary = privacy ? `${label}: amounts hidden while privacy mode is on`
    : `${label}: ${now.label} ${aud(now.points[last] ?? 0)} by day ${last + 1}, ${before.label} ${aud(before.points[Math.min(last, before.points.length - 1)] ?? 0)} by the same day`;
  return (
    <>
      <p className="ai-chart-key">
        <span><i data-line="now" aria-hidden />{now.label}</span>
        <span><i data-line="before" aria-hidden />{before.label}</span>
      </p>
      <div ref={wrap} className="mh-chart ai-compare" style={{ height: H }} role="img" aria-label={summary} data-interactive="true"
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType === "mouse") setDay(null); }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          <line x1="0" x2={W} y1={H - 1} y2={H - 1} stroke="var(--mh-line)" vectorEffect="non-scaling-stroke" />
          {privacy ? <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="ai-line-now" vectorEffect="non-scaling-stroke" /> : (
            <>
              <path d={geo.before} className="ai-line-before" vectorEffect="non-scaling-stroke" />
              <path d={geo.now} className="ai-line-now" vectorEffect="non-scaling-stroke" />
              {at !== null && <line x1={f(at) * W} x2={f(at) * W} y1="0" y2={H} stroke="var(--mh-line-strong)" vectorEffect="non-scaling-stroke" />}
            </>
          )}
        </svg>
        {!privacy && at === null && last >= 0 && (
          <span aria-hidden className="mh-chart-dot" style={{ left: `${f(last) * 100}%`, top: geo.y(now.points[last]) }} />
        )}
        {at !== null && (
          <>
            {at <= last && <span aria-hidden className="mh-bead" style={{ left: `${f(at) * 100}%`, top: geo.y(now.points[at]) }} />}
            <span aria-hidden className="mh-bead-read" style={{ left: `${f(at) * 100}%`, translate: `${-f(at) * 100}% 0` }}>
              Day {at + 1}
              {at <= last && <b>{aud(now.points[at])}</b>}
              {at < before.points.length && <span>{before.label} {aud(before.points[at])}</span>}
            </span>
          </>
        )}
      </div>
      <Axis from="Day 1" to={`Day ${days}`} />
    </>
  );
}

function ShareBars({ bars }: { bars: { label: string; pct: number; valueLabel: string }[] }) {
  const privacy = usePrivacy();
  return (
    <ul className="ai-bars">
      {bars.map((b, i) => (
        <li key={i}>
          <span className="ai-bars-name">{b.label}</span>
          <span className="ai-bars-value mh-amount">{b.valueLabel}</span>
          <b className="mh-amount">{b.pct}%</b>
          <span className="ai-bars-track" aria-hidden>{!privacy && <i style={{ width: `${Math.max(1, b.pct)}%` }} />}</span>
        </li>
      ))}
    </ul>
  );
}

function Payments({ items }: { items: { label: string; sub: string; valueLabel: string }[] }) {
  return (
    <ul className="ai-pays">
      {items.map((b, i) => (
        <li key={i}><span className="ai-pays-day">{b.sub}</span><span className="ai-bars-name">{b.label}</span><b className="mh-amount">{b.valueLabel}</b></li>
      ))}
    </ul>
  );
}
