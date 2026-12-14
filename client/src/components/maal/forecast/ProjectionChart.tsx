import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, Flag, KeyRound, Landmark, Palmtree, Percent, Target, TriangleAlert, type LucideIcon } from "lucide-react";
import { aud, audTick } from "@/components/maal/home/format";
import type { ForecastEvent, Milestone, Projection, Row } from "./api";
import { EVENT_ICONS } from "./EventForms";

export type ChartMode = "networth" | "cashflow" | "success";

function iconFor(m: Milestone, events: ForecastEvent[]): LucideIcon {
  if (m.key === "retirement") return Palmtree;
  if (m.key === "super_access") return KeyRound;
  if (m.key === "age_pension") return Landmark;
  if (m.key === "min_drawdown") return Percent;
  if (m.key === "depleted") return TriangleAlert;
  if (m.key === "life_expectancy") return Flag;
  if (m.key.startsWith("goal:")) return Target;
  if (m.key.startsWith("event:")) {
    const ev = events.find((e) => `event:${e.id}` === m.key);
    return (ev && EVENT_ICONS[ev.type]) || CalendarDays;
  }
  return CalendarDays;
}

/** Rounded axis bounds with ~4 ticks. */
function ticks(min: number, max: number, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step = 10 ** Math.floor(Math.log10(span / count));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => span / s <= count) ?? step * 10;
  const lo = Math.floor(min / nice) * nice;
  const hi = Math.ceil(max / nice) * nice;
  const out: number[] = [];
  for (let v = lo; v <= hi + nice / 2; v += nice) out.push(Math.round(v));
  return out;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Cash flow bar parts for one year: money in (pay and Age Pension after tax), drawn from savings, spending. */
export function flowParts(r: Row) {
  const income = r.cashflow.income + r.cashflow.agePension;
  const drawn = Math.max(0, r.cashflow.expenses - income);
  return { income, drawn, expenses: r.cashflow.expenses, net: r.cashflow.net };
}

/**
 * Projection by age: net worth line and area, cash flow bars or the market
 * scenario band, with milestone markers whose cards open on hover or focus.
 * In privacy mode the chart flattens and the axis hides its figures.
 */
export function ProjectionChart({ projection, mode, events, privacy, target }: {
  projection: Projection; mode: ChartMode; events: ForecastEvent[]; privacy: boolean; target: number;
}) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const gradId = useId().replace(/:/g, "");
  const compact = width > 0 && width < 640;
  const H = compact ? 260 : 340;
  const pad = { l: 8, r: compact ? 52 : 64, t: 34, b: 34 };
  const rows = projection.rows;
  const band = projection.success?.band ?? [];

  const { min, max } = useMemo(() => {
    let lo = 0, hi = 0;
    if (mode === "success" && band.length) for (const b of band) { lo = Math.min(lo, b.p10); hi = Math.max(hi, b.p90); }
    else if (mode === "cashflow") for (const r of rows.slice(1)) { const f = flowParts(r); lo = Math.min(lo, -f.expenses); hi = Math.max(hi, f.income + f.drawn); }
    else for (const r of rows) { lo = Math.min(lo, r.netWorth); hi = Math.max(hi, r.netWorth); }
    return { min: lo, max: hi };
  }, [rows, band, mode]);

  const yTicks = useMemo(() => ticks(min, max), [min, max]);
  const y0 = yTicks[0], y1 = yTicks[yTicks.length - 1];
  const innerW = Math.max(1, width - pad.l - pad.r);
  const innerH = H - pad.t - pad.b;
  const n = Math.max(1, rows.length - 1);
  const x = (t: number) => pad.l + (t / n) * innerW;
  const flatY = pad.t + innerH * 0.55;
  const y = (v: number) => (privacy ? flatY : pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * innerH);

  useEffect(() => { setActive(null); setHover(null); }, [mode]);

  const every = Math.max(4, Math.ceil(64 / (innerW / n) / 4) * 4);
  const xLabels = rows.filter((r) => r.t === 0 || (r.t % every === 0 && r.t <= n - 2 && x(r.t) - x(0) > 64));

  const linePath = (pick: (r: Row, i: number) => number) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.t).toFixed(1)},${y(pick(r, i)).toFixed(1)}`).join("");
  // One marker per age: later milestones at the same age join its card.
  const markers: (Milestone & { more: Milestone[] })[] = [];
  for (const m of projection.milestones) {
    if (m.key === "today") continue;
    const same = markers.find((x) => x.age === m.age);
    if (same) same.more.push(m); else markers.push({ ...m, more: [] });
  }
  const pointValue = (m: Milestone) => {
    const r = rows.find((row) => row.age === m.age);
    if (!r) return 0;
    if (mode === "success") return band[r.t]?.p50 ?? r.netWorth;
    if (mode === "cashflow") return 0;
    return r.netWorth;
  };

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const t = Math.round(((e.clientX - box.left - pad.l) / innerW) * n);
    setHover(Math.max(0, Math.min(n, t)));
  }

  const hoverRow = hover != null ? rows[hover] : null;
  const label = mode === "cashflow" ? "Cash flow" : mode === "success" ? "Median net worth across market scenarios" : "Net worth";
  const retireRow = rows.find((r) => r.age === projection.summary.retirementAge);
  const zeroY = y(0);

  return (
    <div className="fc-chartbox">
      {mode === "cashflow" && (
        <ul className="fc-legend" aria-label="Legend">
          <li><i data-k="income" />Income after tax</li>
          <li><i data-k="drawn" />Drawn from savings</li>
          <li><i data-k="expenses" />Expenses</li>
        </ul>
      )}
      {mode === "success" && (
        <ul className="fc-legend" aria-label="Legend">
          <li><i data-k="median" />Median</li>
          <li><i data-k="band" />Middle 80% of scenarios</li>
        </ul>
      )}
      <div ref={wrapRef} className="fc-chart" style={{ height: H }} data-privacy={privacy || undefined}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={`${label} by age from ${rows[0].age} to ${rows[rows.length - 1].age}${privacy ? ". Figures hidden." : ""}`}>
            <defs>
              <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--mh-chart)" stopOpacity=".18" />
                <stop offset="100%" stopColor="var(--mh-chart)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {!privacy && yTicks.map((v) => (
              <g key={v}>
                <line x1={pad.l} x2={pad.l + innerW} y1={y(v)} y2={y(v)} className={v === 0 ? "fc-grid fc-grid-zero" : "fc-grid"} />
                <text x={width - 4} y={y(v) + 4} textAnchor="end" className="fc-axis">{audTick(v, y1 - y0)}</text>
              </g>
            ))}
            {xLabels.map((r) => (
              <text key={r.t} x={x(r.t)} y={H - 10} textAnchor={r.t === 0 ? "start" : "middle"} className="fc-axis">{r.t === 0 ? "Today" : `Age ${r.age}`}</text>
            ))}
            {retireRow && <line x1={x(retireRow.t)} x2={x(retireRow.t)} y1={pad.t} y2={pad.t + innerH} className="fc-retire" />}

            {(mode === "networth" || privacy) && (
              <>
                {!privacy && <path d={`${linePath((r) => r.netWorth)}L${x(n)},${zeroY}L${x(0)},${zeroY}Z`} fill={`url(#${gradId})`} />}
                <path d={linePath((r) => r.netWorth)} className="fc-line" />
              </>
            )}
            {!privacy && mode === "cashflow" && rows.slice(1).map((r) => {
              const bw = Math.max(1.5, innerW / n - (compact ? 1.5 : 3));
              const f = flowParts(r);
              const yi = y(f.income), yd = y(f.income + f.drawn), ye = y(-f.expenses);
              return (
                <g key={r.t} data-hover={hover === r.t || undefined}>
                  {f.income > 0 && <rect x={x(r.t) - bw / 2} width={bw} y={yi} height={Math.max(1, zeroY - yi)} rx={1.5} className="fc-bar" data-k="income" />}
                  {f.drawn > 0 && <rect x={x(r.t) - bw / 2} width={bw} y={yd} height={Math.max(1, yi - yd)} rx={1.5} className="fc-bar" data-k="drawn" />}
                  {f.expenses > 0 && <rect x={x(r.t) - bw / 2} width={bw} y={zeroY} height={Math.max(1, ye - zeroY)} rx={1.5} className="fc-bar" data-k="expenses" />}
                </g>
              );
            })}
            {!privacy && mode === "success" && band.length > 0 && (
              <>
                <path className="fc-band" d={`${band.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(b.p90).toFixed(1)}`).join("")}${band.slice().reverse().map((b, i) => `L${x(band.length - 1 - i).toFixed(1)},${y(b.p10).toFixed(1)}`).join("")}Z`} />
                <path className="fc-line" d={band.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(b.p50).toFixed(1)}`).join("")} />
                <line x1={pad.l} x2={pad.l + innerW} y1={y(target)} y2={y(target)} className="fc-target" />
              </>
            )}

            {mode !== "cashflow" && markers.map((m) => {
              const r = rows.find((row) => row.age === m.age);
              if (!r) return null;
              return <line key={m.key} x1={x(r.t)} x2={x(r.t)} y1={y(pointValue(m))} y2={pad.t + innerH} className="fc-stem" />;
            })}
            {hoverRow && <line x1={x(hoverRow.t)} x2={x(hoverRow.t)} y1={pad.t} y2={pad.t + innerH} className="fc-cross" />}
            {hoverRow && mode !== "cashflow" && !privacy && (
              <circle cx={x(hoverRow.t)} cy={y(mode === "success" ? band[hoverRow.t]?.p50 ?? 0 : hoverRow.netWorth)} r={4} className="fc-dot" />
            )}
            <rect x={pad.l} y={pad.t} width={innerW} height={innerH} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
          </svg>
        )}
        {width > 0 && mode === "success" && !privacy && band.length > 0 && (
          <>
            <span className="fc-pill" style={{ left: x(0), top: y(band[0].p50) - 30 }}><span className="mh-amount">{aud(band[0].p50)}</span> today</span>
            <span className="fc-pill fc-pill--end" style={{ left: x(n), top: y(target) - 30 }}>Target: <span className="mh-amount">{aud(target)}</span></span>
          </>
        )}
        {width > 0 && mode !== "cashflow" && markers.map((m) => {
          const r = rows.find((row) => row.age === m.age);
          if (!r) return null;
          const Icon = iconFor(m, events);
          const left = x(r.t);
          const top = y(pointValue(m));
          const open = active === m.key;
          return (
            <div key={m.key} className="fc-marker" style={{ left, top }} data-kind={m.key === "depleted" ? "alert" : undefined}>
              <button type="button" className="fc-marker-btn" aria-label={`${[m, ...m.more].map((x) => x.label).join(", ")}, age ${m.age}`} aria-expanded={open}
                onMouseEnter={() => setActive(m.key)} onMouseLeave={() => setActive((k) => (k === m.key ? null : k))}
                onFocus={() => setActive(m.key)} onBlur={() => setActive((k) => (k === m.key ? null : k))}>
                <Icon aria-hidden />
              </button>
              {open && <MarkerCard alignRight={left > width * 0.6} icon={<Icon aria-hidden />} milestone={m} more={m.more} value={pointValue(m)} mode={mode} />}
            </div>
          );
        })}
        {hoverRow && !active && width > 0 && (
          <Tooltip left={x(hoverRow.t)} width={width} row={hoverRow} mode={mode} projection={projection} />
        )}
      </div>
    </div>
  );
}

function Tooltip({ left, width, row, mode, projection }: { left: number; width: number; row: Row; mode: ChartMode; projection: Projection }) {
  const b = projection.success?.band[row.t];
  const ms = projection.milestones.find((m) => m.age === row.age && m.key !== "today");
  let lines: { k: string; v: number; tone?: string }[] = [];
  if (mode === "networth") lines = [{ k: "Net worth", v: row.netWorth }];
  if (mode === "cashflow") {
    const f = flowParts(row);
    lines = [{ k: "Income after tax", v: f.income, tone: "income" }, ...(f.drawn > 0 ? [{ k: "Drawn from savings", v: f.drawn, tone: "drawn" }] : []), { k: "Expenses", v: -f.expenses, tone: "expenses" }, { k: "Left over", v: f.net }];
  }
  if (mode === "success" && b) lines = [{ k: "Top 10%", v: b.p90 }, { k: "Median", v: b.p50 }, { k: "Bottom 10%", v: b.p10 }];
  const w = 210;
  const l = Math.min(Math.max(left + 14, 0), width - w);
  return (
    <div className="fc-tip" style={{ left: left + 14 + w > width ? left - w - 14 : l, top: 8, width: w }} aria-hidden>
      <p className="fc-tip-head">{row.t === 0 ? "Today" : `Age ${row.age} · ${row.year}`}</p>
      {ms && mode === "networth" && <p className="fc-tip-ms">{ms.label}</p>}
      <dl>{lines.map((x) => <div key={x.k}><dt>{x.tone && <i data-k={x.tone} />}{x.k}</dt><dd className="mh-amount">{aud(x.v)}</dd></div>)}</dl>
    </div>
  );
}

function MarkerCard({ milestone: m, more, icon, value, mode, alignRight }: { milestone: Milestone; more: Milestone[]; icon: ReactNode; value: number; mode: ChartMode; alignRight: boolean }) {
  return (
    <div className="fc-mcard" data-align={alignRight ? "right" : "left"} role="tooltip">
      <p className="fc-mcard-title">{icon}{m.label}</p>
      <p className="fc-mcard-sub">Age {m.age} · {m.year}</p>
      <p className="fc-mcard-detail">{m.detail}</p>
      {more.map((x) => <p key={x.key} className="fc-mcard-detail"><strong>{x.label}.</strong> {x.detail}</p>)}
      <dl className="fc-mcard-kv">
        <div><dt>{mode === "success" ? "Median net worth" : "Net worth"}</dt><dd className="mh-amount">{aud(mode === "success" ? value : m.netWorth)}</dd></div>
      </dl>
    </div>
  );
}
