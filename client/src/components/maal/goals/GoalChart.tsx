import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
export function GoalChart({ past, projected, target, targetDate, privacy, height = 190, range = "all" }: {
  past: Point[]; projected: Point[]; target: number; targetDate: string | null; privacy: boolean; height?: number;
  range?: "1y" | "5y" | "all";
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const gid = useId().replace(/:/g, "");
  const H = height;
  const pad = { l: 2, r: 2, t: 26, b: 26 };

  const data = useMemo(() => {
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
    return { t0, t1, vmax: vmax * 1.08, due, todayT };
  }, [past, projected, target, targetDate, range]);

  const innerW = Math.max(1, width - pad.l - pad.r);
  const innerH = H - pad.t - pad.b;
  const x = (t: number) => pad.l + ((t - data.t0) / (data.t1 - data.t0)) * innerW;
  const y = (v: number) => (privacy ? pad.t + innerH * 0.55 : pad.t + (1 - v / data.vmax) * innerH);
  const pts = (list: Point[]) => list.map((p) => [x(toDate(p.date)!.getTime()), y(p.value)] as const);
  const path = (xy: (readonly [number, number])[]) => xy.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join("");
  const pastXY = pts(past);
  const projXY = pts(projected);
  const last = pastXY[pastXY.length - 1];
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
        <svg width={width} height={H} role="img" aria-label={privacy ? "Goal progress chart, amounts hidden" : `Goal progress: ${aud(past[past.length - 1]?.value ?? 0)} of ${aud(target)}`}>
          <defs>
            <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--mh-chart-fill)" />
              <stop offset="1" stopColor="var(--mh-chart-fill-end)" />
            </linearGradient>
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
          {!privacy && projXY.length > 1 && <path d={path(projXY)} className="gl-proj" />}
          {last && !privacy && (
            <>
              <circle cx={last[0]} cy={last[1]} r={4.5} className="gl-today" />
              <text x={last[0]} y={last[1] - 10} textAnchor="middle" className="gl-axis">Today</text>
            </>
          )}
          {years.map((yr) => (
            <text key={yr} x={x(new Date(yr, 0, 1).getTime())} y={H - 6} textAnchor={x(new Date(yr, 0, 1).getTime()) < 20 ? "start" : "middle"} className="gl-axis">{yr}</text>
          ))}
        </svg>
      )}
    </div>
  );
}
