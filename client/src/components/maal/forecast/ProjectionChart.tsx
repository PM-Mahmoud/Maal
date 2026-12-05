import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarDays, CircleDot, Heart, House, KeyRound, Landmark, Palmtree, TriangleAlert, Baby, GraduationCap, Gift, BriefcaseBusiness, ChartColumn, Sparkle, type LucideIcon } from "lucide-react";
import { aud, audTick } from "@/components/maal/home/format";
import type { ForecastEvent, Milestone, Projection, Row } from "./api";

export type ChartMode = "networth" | "cashflow" | "success";

const EVENT_ICONS: Record<string, LucideIcon> = {
  buy_home: House, sell_home: House, have_kid: Baby, education_savings: GraduationCap, windfall: Gift,
  additional_income: BriefcaseBusiness, equity: ChartColumn, custom: Sparkle,
};

function iconFor(m: Milestone, events: ForecastEvent[]): LucideIcon {
  if (m.key === "today") return CircleDot;
  if (m.key === "retirement") return Palmtree;
  if (m.key === "super_access") return KeyRound;
  if (m.key === "age_pension") return Landmark;
  if (m.key === "depleted") return TriangleAlert;
  if (m.key === "life_expectancy") return Heart;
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

const valueOf = (mode: ChartMode, r: Row) => (mode === "cashflow" ? r.cashflow.net : r.netWorth);

/**
 * Projection by age: net worth line, cash-flow bars or the Monte Carlo band,
 * with milestone markers whose cards open on hover or keyboard focus.
 */
export function ProjectionChart({ projection, mode, events, highlight }: { projection: Projection; mode: ChartMode; events: ForecastEvent[]; highlight?: string | null }) {
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const compact = width > 0 && width < 640;
  const H = compact ? 260 : 340;
  const pad = { l: 8, r: compact ? 58 : 76, t: 30, b: 34 };
  const rows = projection.rows;
  const band = projection.success?.band ?? [];

  const { min, max } = useMemo(() => {
    let lo = 0, hi = 0;
    if (mode === "success" && band.length) for (const b of band) { lo = Math.min(lo, b.p10); hi = Math.max(hi, b.p90); }
    else for (const r of rows) { const v = valueOf(mode, r); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return { min: lo, max: hi };
  }, [rows, band, mode]);

  const yTicks = useMemo(() => ticks(min, max), [min, max]);
  const y0 = yTicks[0], y1 = yTicks[yTicks.length - 1];
  const innerW = Math.max(1, width - pad.l - pad.r);
  const innerH = H - pad.t - pad.b;
  const n = Math.max(1, rows.length - 1);
  const x = (t: number) => pad.l + (t / n) * innerW;
  const y = (v: number) => pad.t + (1 - (v - y0) / (y1 - y0 || 1)) * innerH;

  useEffect(() => { if (highlight) setActive(highlight); }, [highlight]);

  // Label every 4, 8, 12… years so neighbouring labels never collide.
  const every = Math.max(4, Math.ceil(64 / (innerW / n) / 4) * 4);
  const xLabels = rows.filter((r) => r.t === 0 || (r.t % every === 0 && r.t <= n - 2 && x(r.t) - x(0) > 84));

  const linePath = (pick: (r: Row) => number) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.t).toFixed(1)},${y(pick(r)).toFixed(1)}`).join("");
  const markers = mode === "cashflow" ? projection.milestones.filter((m) => m.key !== "today") : projection.milestones;
  const pointValue = (m: Milestone) => {
    const r = rows.find((row) => row.age === m.age);
    if (!r) return 0;
    if (mode === "success") return band[r.t]?.p50 ?? r.netWorth;
    return valueOf(mode, r);
  };

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
    const t = Math.round(((e.clientX - box.left - pad.l) / innerW) * n);
    setHover(Math.max(0, Math.min(n, t)));
  }

  const hoverRow = hover != null ? rows[hover] : null;
  const label = mode === "cashflow" ? "Net cash flow" : mode === "success" ? "Median net worth" : "Net worth";

  return (
    <div ref={wrapRef} className="fc-chart" style={{ height: H }}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={`${label} by age from ${rows[0].age} to ${rows[rows.length - 1].age}`}>
          {yTicks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={pad.l + innerW} y1={y(v)} y2={y(v)} className={v === 0 ? "fc-grid fc-grid-zero" : "fc-grid"} />
              <text x={width - 4} y={y(v) + 4} textAnchor="end" className="fc-axis">{audTick(v, y1 - y0)}</text>
            </g>
          ))}
          {xLabels.map((r) => (
            <g key={r.t}>
              <line x1={x(r.t)} x2={x(r.t)} y1={pad.t} y2={pad.t + innerH} className="fc-grid fc-grid-v" />
              <text x={x(r.t)} y={H - 10} textAnchor={r.t === 0 ? "start" : "middle"} className="fc-axis fc-axis-x">{r.t === 0 ? "TODAY" : `AGE ${r.age}`}</text>
            </g>
          ))}

          {mode === "networth" && (
            <>
              <path d={linePath((r) => r.netWorth)} className="fc-line" />
              {rows.some((r) => r.netWorth < 0) && (
                <path d={linePath((r) => Math.min(0, r.netWorth))} className="fc-line fc-line-neg" />
              )}
            </>
          )}
          {mode === "cashflow" && rows.slice(1).map((r) => {
            const bw = Math.max(1.5, innerW / n - (compact ? 1 : 2));
            const v = r.cashflow.net;
            return <rect key={r.t} x={x(r.t) - bw / 2} width={bw} y={Math.min(y(v), y(0))} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={1} className={v >= 0 ? "fc-bar" : "fc-bar fc-bar-neg"} />;
          })}
          {mode === "success" && band.length > 0 && (
            <>
              <path className="fc-band" d={`${band.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(b.p90).toFixed(1)}`).join("")}${band.slice().reverse().map((b, i) => `L${x(band.length - 1 - i).toFixed(1)},${y(b.p10).toFixed(1)}`).join("")}Z`} />
              <path className="fc-line" d={band.map((b, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(b.p50).toFixed(1)}`).join("")} />
            </>
          )}

          {markers.map((m) => {
            const r = rows.find((row) => row.age === m.age);
            if (!r) return null;
            return <line key={m.key} x1={x(r.t)} x2={x(r.t)} y1={y(pointValue(m))} y2={pad.t + innerH} className={m.key === "today" ? "fc-today" : "fc-stem"} />;
          })}
          {hoverRow && (
            <line x1={x(hoverRow.t)} x2={x(hoverRow.t)} y1={pad.t} y2={pad.t + innerH} className="fc-cross" />
          )}
          <rect x={pad.l} y={pad.t} width={innerW} height={innerH} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} />
        </svg>
      )}
      {width > 0 && markers.map((m) => {
        const r = rows.find((row) => row.age === m.age);
        if (!r) return null;
        const Icon = iconFor(m, events);
        const left = x(r.t);
        const top = y(pointValue(m));
        const open = active === m.key;
        const alignRight = left > width * 0.6;
        return (
          <div key={m.key} className="fc-marker" style={{ left, top }} data-kind={m.key === "depleted" ? "alert" : m.key === "today" ? "today" : undefined}>
            <button type="button" className="fc-marker-btn" aria-label={`${m.label}, age ${m.age}`} aria-expanded={open}
              onMouseEnter={() => setActive(m.key)} onMouseLeave={() => setActive((k) => (k === m.key ? null : k))}
              onFocus={() => setActive(m.key)} onBlur={() => setActive((k) => (k === m.key ? null : k))}>
              <Icon aria-hidden />
            </button>
            {open && (
              <MarkerCard alignRight={alignRight} icon={<Icon aria-hidden />} milestone={m} value={pointValue(m)} mode={mode} />
            )}
          </div>
        );
      })}
      {hoverRow && !active && width > 0 && (
        <div className="fc-tip" style={{ left: Math.min(Math.max(x(hoverRow.t), 70), width - 90), top: 4 }} aria-hidden>
          <strong className="mh-amount">{aud(mode === "success" ? band[hoverRow.t]?.p50 ?? 0 : valueOf(mode, hoverRow))}</strong>
          <span>{hoverRow.t === 0 ? "Today" : `Age ${hoverRow.age} · ${hoverRow.year}`}</span>
        </div>
      )}
    </div>
  );
}

function MarkerCard({ milestone: m, icon, value, mode, alignRight }: { milestone: Milestone; icon: ReactNode; value: number; mode: ChartMode; alignRight: boolean }) {
  return (
    <div className="fc-mcard" data-align={alignRight ? "right" : "left"} role="tooltip">
      <p className="fc-mcard-title">{icon}{m.label}</p>
      <dl className="fc-mcard-kv">
        <div><dt>{mode === "cashflow" ? "Net cash flow" : mode === "success" ? "Median net worth" : "Net worth"}</dt><dd className="mh-amount">{aud(value)}</dd></div>
        <div><dt>Age</dt><dd>{m.age} in {m.year}</dd></div>
      </dl>
      <p className="fc-mcard-detail">{m.detail}</p>
    </div>
  );
}
