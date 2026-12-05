import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { SchedulePoint } from "./api";
import { audCents, count, monthLabel, plural } from "./format";

/**
 * Vesting schedule (HEL-153): units vested by the end of each month (filled
 * area) against the units granted (dashed line). Hover, tap or arrow keys
 * show the month's vesting, monthly total and total vested.
 */
export function VestingChart({ points, todayMonth }: { points: SchedulePoint[]; todayMonth: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [idx, setIdx] = useState<number | null>(null);
  const grad = useId();

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const update = () => setWidth(Math.max(280, el.clientWidth));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const height = width < 480 ? 220 : 280;
  const padL = 44; const padR = 12; const padT = 14; const padB = 28;
  const innerW = width - padL - padR; const innerH = height - padT - padB;

  const geo = useMemo(() => {
    const max = Math.max(1, ...points.map((p) => p.total));
    const step = points.length > 1 ? innerW / (points.length - 1) : 0;
    const x = (i: number) => padL + i * step;
    const y = (v: number) => padT + innerH - (v / max) * innerH;
    const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.vested).toFixed(1)}`).join(" ");
    const total = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.total).toFixed(1)}`).join(" ");
    const area = points.length ? `${line} L${x(points.length - 1).toFixed(1)},${padT + innerH} L${padL},${padT + innerH} Z` : "";
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: max * f, y: y(max * f) }));
    const every = Math.max(1, Math.ceil(points.length / (width < 480 ? 3 : 6)));
    const labels = points.map((p, i) => ({ i, label: monthLabel(p.month, true) })).filter(({ i }) => i % every === 0);
    const today = points.findIndex((p) => p.month === todayMonth);
    return { x, y, line, total, area, ticks, labels, today, max };
  }, [points, innerW, innerH, width, todayMonth]);

  if (points.length < 2) return <p className="eq-muted eq-chart-empty">Your vesting chart appears once a grant has a date.</p>;

  const pick = (clientX: number) => {
    const rect = wrap.current?.getBoundingClientRect();
    if (!rect) return;
    const rel = clientX - rect.left - padL;
    setIdx(Math.max(0, Math.min(points.length - 1, Math.round((rel / innerW) * (points.length - 1)))));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const start = idx ?? (geo.today >= 0 ? geo.today : points.length - 1);
    setIdx(Math.max(0, Math.min(points.length - 1, start + (e.key === "ArrowRight" ? 1 : -1))));
  };
  const p = idx === null ? null : points[idx];
  const tipLeft = idx === null ? 0 : geo.x(idx);
  const fmtTick = (v: number) => (geo.max >= 10000 ? `${String(Number((v / 1000).toFixed(v >= 100000 ? 0 : 1)))}k` : count(Math.round(v)));

  return (
    <div className="eq-chart" ref={wrap}>
      <p className="eq-chart-axis-title">Number of units</p>
      <svg width={width} height={height} role="img" tabIndex={0} onKeyDown={onKey}
        aria-label={`Vesting schedule from ${monthLabel(points[0].month)} to ${monthLabel(points[points.length - 1].month)}: ${count(points[points.length - 1].vested)} of ${count(points[points.length - 1].total)} units vested by the end. Use the arrow keys to read each month.`}
        onMouseMove={(e) => pick(e.clientX)} onMouseLeave={() => setIdx(null)}
        onTouchStart={(e) => pick(e.touches[0].clientX)} onTouchMove={(e) => pick(e.touches[0].clientX)}
        onBlur={() => setIdx(null)}>
        <defs>
          <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--mh-chart)" stopOpacity=".32" />
            <stop offset="100%" stopColor="var(--mh-chart)" stopOpacity=".04" />
          </linearGradient>
        </defs>
        {geo.ticks.map((t) => (
          <g key={t.v}>
            <line x1={padL} x2={width - padR} y1={t.y} y2={t.y} className="eq-gridline" />
            <text x={padL - 8} y={t.y + 4} textAnchor="end" className="eq-axis">{fmtTick(t.v)}</text>
          </g>
        ))}
        {geo.labels.map(({ i, label }) => (
          <text key={i} x={geo.x(i)} y={height - 8} textAnchor={i === 0 ? "start" : "middle"} className="eq-axis eq-axis-x">{label}</text>
        ))}
        <path d={geo.area} fill={`url(#${grad})`} />
        <path d={geo.total} className="eq-total-line" />
        <path d={geo.line} className="eq-vested-line" />
        {geo.today >= 0 && <line x1={geo.x(geo.today)} x2={geo.x(geo.today)} y1={padT} y2={padT + innerH} className="eq-today" />}
        {p && idx !== null && (
          <>
            <line x1={tipLeft} x2={tipLeft} y1={padT} y2={padT + innerH} className="eq-cursor" />
            <circle cx={tipLeft} cy={geo.y(p.vested)} r={4.5} className="eq-dot" />
          </>
        )}
      </svg>
      {p && idx !== null && (
        <div className="eq-tooltip" role="status" style={{ left: Math.min(Math.max(tipLeft, 120), width - 120) }}>
          <p className="eq-tooltip-title">{monthLabel(p.month)}</p>
          {p.events.length > 0 && (
            <>
              <div className="eq-tooltip-row eq-tooltip-head"><span>New units vesting</span><span>Value</span></div>
              {p.events.map((e) => (
                <div key={e.grantId} className="eq-tooltip-row"><span>{e.grantRef}: <span className="mh-amount">{plural(e.units, "unit")}</span></span><span className="mh-amount">{audCents(e.value)}</span></div>
              ))}
              <div className="eq-tooltip-row"><span>Monthly total<small className="mh-amount">{plural(p.monthUnits, "unit")}</small></span><span className="mh-amount">{audCents(p.monthValue)}</span></div>
            </>
          )}
          {!p.events.length && <p className="eq-tooltip-none">Nothing vests this month.</p>}
          <div className="eq-tooltip-row eq-tooltip-strong"><span>Total vested<small className="mh-amount">{plural(p.vested, "unit")}</small></span><span className="mh-amount">{audCents(p.vestedValue)}</span></div>
        </div>
      )}
      <ul className="eq-legend">
        <li><span className="eq-swatch eq-swatch--vested" aria-hidden />Vested</li>
        <li><span className="eq-swatch eq-swatch--total" aria-hidden />Total units</li>
      </ul>
    </div>
  );
}
