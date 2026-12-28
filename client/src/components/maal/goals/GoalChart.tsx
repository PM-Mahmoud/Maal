import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { aud } from "@/components/maal/home/format";
import { toDate, type Point } from "../../../../../shared/goals.mjs";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/**
 * Goal progress chart (Figma 276:718 / 276:869): saved so far (solid line and
 * area), projected at the monthly amount (dashed), the target (dashed line)
 * and the target date (dotted). Privacy mode flattens the line and hides
 * every amount, like the other money charts.
 */
export function GoalChart({ past, projected, target, targetDate, privacy, height = 190, range = "all", plan }: {
  past: Point[]; projected: Point[]; target: number; targetDate: string | null; privacy: boolean; height?: number;
  range?: "1y" | "5y" | "all";
  /** Lets the member drag the finish: gets the date under the pointer, or months to move by. */
  plan?: { label: string; saved: Date | null; months: number; onDate: (d: Date) => void; onMove: (months: number) => void };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const H = height;
  const pad = { l: 2, r: 2, t: 26, b: 26 };

  // The time axis holds still while the finish is dragged, so it stays under the pointer.
  const [dragX, setDragX] = useState<number | null>(null);
  const dragging = dragX !== null;
  const held = useRef<{ t0: number; t1: number; vmax: number; due: number | null; todayT: number } | null>(null);

  const live = useMemo(() => {
    const all = [...past, ...projected].map((p) => ({ t: toDate(p.date)?.getTime() ?? 0, v: p.value }));
    const due = toDate(targetDate)?.getTime() ?? null;
    let t0 = Math.min(...all.map((p) => p.t));
    let t1 = Math.max(...all.map((p) => p.t), due ?? 0);
    const todayT = toDate(past[past.length - 1]?.date)?.getTime() ?? Date.now();
    const yearMs = 365.25 * 864e5;
    if (range === "1y") { t0 = Math.max(t0, todayT - yearMs / 2); t1 = Math.min(t1, todayT + yearMs / 2); }
    if (range === "5y") { t0 = Math.max(t0, todayT - 2.5 * yearMs); t1 = Math.min(t1, todayT + 2.5 * yearMs); }
    if (t1 - t0 < 90 * 864e5) t1 = t0 + 90 * 864e5;
    const vmax = Math.max(target, ...all.map((p) => p.v), 1);
    if (plan && range === "all") {
      // Room to drag the finish later. The axis follows the saved plan, so letting go doesn't move it.
      const saved = Math.max(plan.saved?.getTime() ?? 0, due ?? 0, todayT);
      t1 = Math.max(saved + (saved - todayT) * 0.35, t1);
    }
    return { t0, t1, vmax: vmax * 1.08, due, todayT };
  }, [past, projected, target, targetDate, range, !!plan, plan?.saved?.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = (dragging && held.current) || live;

  const innerW = Math.max(1, width - pad.l - pad.r);
  const innerH = H - pad.t - pad.b;
  const x = (t: number) => pad.l + ((t - data.t0) / (data.t1 - data.t0)) * innerW;
  const y = (v: number) => (privacy ? pad.t + innerH * 0.55 : pad.t + (1 - v / data.vmax) * innerH);
  const pts = (list: Point[]) => list.map((p) => [x(toDate(p.date)!.getTime()), y(p.value)] as const);
  const path = (xy: (readonly [number, number])[]) => xy.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join("");
  const pastXY = pts(past);
  const projXY = pts(projected);
  const last = pastXY[pastXY.length - 1];
  const end = plan && !privacy && projXY.length > 1 ? projXY[projXY.length - 1] : null;
  // While dragged the finish follows the pointer; it settles on its month when let go.
  if (end && dragX !== null) projXY[projXY.length - 1] = [dragX, end[1]];
  const endX = dragX ?? end?.[0] ?? 0;
  const past1 = !!end && !dragging && end[0] > width + 1; // the finish is beyond this range
  const drag = (e: PointerEvent<SVGGElement>) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !plan) return;
    const px = Math.min(width - pad.r, Math.max(pad.l, e.clientX - box.left));
    setDragX(px);
    plan.onDate(new Date(data.t0 + ((px - pad.l) / innerW) * (data.t1 - data.t0)));
  };
  const years: number[] = [];
  if (width > 0) {
    const y0 = new Date(data.t0).getFullYear();
    const y1 = new Date(data.t1).getFullYear();
    const step = Math.max(1, Math.ceil((y1 - y0 + 1) / Math.max(2, Math.floor(innerW / 90))));
    for (let yr = y0; yr <= y1; yr += step) {
      const t = new Date(yr, 0, 1).getTime();
      if (t >= data.t0 && t <= data.t1) years.push(yr);
    }
  }
  const dueX = data.due != null && data.due <= data.t1 && data.due >= data.t0 ? x(data.due) : null;
  const targetY = y(target);

  return (
    <div className="gl-chart" ref={ref} style={{ height: H }}>
      {width > 0 && (
        <svg width={width} height={H} role={plan ? "group" : "img"} aria-label={privacy ? "Goal progress chart, amounts hidden" : `Goal progress: ${aud(past[past.length - 1]?.value ?? 0)} of ${aud(target)}`}>
          <defs>
            <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--mh-chart-fill)" />
              <stop offset="1" stopColor="var(--mh-chart-fill-end)" />
            </linearGradient>
            <clipPath id={`c${gid}`}><rect x={0} y={0} width={width} height={H} /></clipPath>
          </defs>
          {[0.25, 0.5, 0.75].map((f) => (
            <line key={f} x1={pad.l} x2={width - pad.r} y1={pad.t + innerH * f} y2={pad.t + innerH * f} className="gl-gridline" />
          ))}
          <line x1={pad.l} x2={width - pad.r} y1={pad.t + innerH} y2={pad.t + innerH} className="gl-gridline" />
          {!privacy && (
            <>
              <line x1={pad.l} x2={width - pad.r} y1={targetY} y2={targetY} className="gl-target" />
              <text x={pad.l} y={targetY - 6} className="gl-axis">Target {aud(target)}</text>
            </>
          )}
          {dueX != null && (
            <>
              <line x1={dueX} x2={dueX} y1={pad.t - 8} y2={pad.t + innerH} className="gl-due" />
              <text x={dueX - 4} y={pad.t - 12} textAnchor="end" className="gl-axis">Target date</text>
            </>
          )}
          {!privacy && pastXY.length > 1 && (
            <path d={`${path(pastXY)}L${last[0].toFixed(1)},${pad.t + innerH}L${pastXY[0][0].toFixed(1)},${pad.t + innerH}Z`} fill={`url(#g${gid})`} />
          )}
          {pastXY.length > 1 && <path d={path(pastXY)} className="gl-line" />}
          {!privacy && projXY.length > 1 && <path d={path(projXY)} className="gl-proj" clipPath={`url(#c${gid})`} />}
          {last && !privacy && (
            <>
              <circle cx={last[0]} cy={last[1]} r={4.5} className="gl-today" />
              <text x={last[0]} y={last[1] - 10} textAnchor="middle" className="gl-axis">Today</text>
            </>
          )}
          {past1 && <text x={width - pad.r} y={targetY - 6} textAnchor="end" className="gl-axis">{plan!.label} →</text>}
          {end && !past1 && (
            <g className="gl-finish" role="slider" tabIndex={0} aria-label="Finish date" aria-valuetext={plan!.label}
              aria-valuemin={1} aria-valuemax={480} aria-valuenow={plan!.months}
              transform={`translate(${endX.toFixed(1)} ${end[1].toFixed(1)})`} data-dragging={dragging || undefined}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); held.current = live; setDragX(endX); }}
              onPointerMove={(e) => { if (dragging) drag(e); }}
              onPointerUp={() => setDragX(null)} onPointerCancel={() => setDragX(null)}
              onKeyDown={(e) => {
                const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 6, PageDown: -6 }[e.key];
                if (by) { e.preventDefault(); plan!.onMove(by); }
              }}>
              <circle r={22} className="gl-finish-hit" />
              <circle r={9} className="gl-finish-dot" />
              <path d="M-3 -3 L-5.5 0 L-3 3 M3 -3 L5.5 0 L3 3" className="gl-finish-arrows" />
            </g>
          )}
          {years.map((yr) => (
            <text key={yr} x={x(new Date(yr, 0, 1).getTime())} y={H - 6} textAnchor={x(new Date(yr, 0, 1).getTime()) < 20 ? "start" : "middle"} className="gl-axis">{yr}</text>
          ))}
        </svg>
      )}
    </div>
  );
}
