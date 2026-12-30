import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { audTick, aud, shortDate } from "./format";
import { usePrivacy } from "./prefs";
import { ChartBead } from "./ChartTip";

type Point = { date: string; value: number };

const W = 1000;          // viewBox width; the SVG stretches horizontally
const AXIS_PX = 60;      // fixed pixel column for the right-hand axis labels

/**
 * Responsive area chart in the Home style: soft blue fill, 2px line, dashed
 * gridlines, a dot on the latest value and compact AUD labels on the right.
 * With fewer than two points it draws a faint placeholder and an overlay message.
 * Hover or touch shows a hairline and a small glass bead on the line, with the
 * date and value under the plot.
 */
export function AreaChart({
  points,
  height = 170,
  emptyMessage,
  label,
  axis = true,
  grid = true,
  straight = false,
}: {
  points: Point[];
  height?: number;
  emptyMessage?: string;
  label: string;
  /** Right-hand value labels (off on the redesigned Home cards). */
  axis?: boolean;
  /** Dashed gridlines (off on the redesigned Home cards). */
  grid?: boolean;
  /** Straight lines between points placed by date, for a projection at a steady rate. */
  straight?: boolean;
}) {
  const gid = useId().replace(/:/g, "");
  const privacy = usePrivacy();
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null); // point index
  const H = height;
  const GUTTER_PX = axis ? AXIS_PX : 0;
  const pad = 8;

  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const vals = points.map((p) => p.value);
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (min === max) { min -= Math.max(1, Math.abs(min) * 0.05); max += Math.max(1, Math.abs(max) * 0.05); }
    const span = max - min;
    const from = Date.parse(points[0].date), days = Date.parse(points[points.length - 1].date) - from;
    const at = (i: number) => (straight && days > 0 ? (Date.parse(points[i].date) - from) / days : i / (points.length - 1));
    const x = (i: number) => at(i) * W;
    const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);
    // Gentle smoothing: horizontal-tangent cubic segments between points.
    let line = `M0,${y(points[0].value).toFixed(1)}`;
    for (let i = 1; i < points.length; i++) {
      const x0 = x(i - 1), x1 = x(i), y0 = y(points[i - 1].value), y1 = y(points[i].value);
      const mx = (x0 + x1) / 2;
      line += straight ? ` L${x1.toFixed(1)},${y1.toFixed(1)}` : ` C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
    }
    const area = `${line} L${W},${H} L0,${H} Z`;
    const ticks = [0, 1, 2, 3].map((k) => {
      const v = max - (span * (k + 0.5)) / 4;
      return { v, y: y(v) };
    });
    return { line, area, ticks, span, x, y, lastY: y(points[points.length - 1].value) };
  }, [points, H, straight]);

  // Touch fires pointerleave as soon as the finger lifts, so a tapped
  // read-out stays until the next tap outside the chart.
  const tapped = hover !== null;
  useEffect(() => {
    if (!tapped) return;
    const away = (e: globalThis.PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [tapped]);

  function onMove(e: PointerEvent<HTMLDivElement>) {
    if (!geo || !wrap.current || privacy) return; // no read-out while amounts are hidden
    const rect = wrap.current.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - rect.left) / (rect.width - GUTTER_PX)));
    const near = (i: number) => Math.abs(geo.x(i) / W - f);
    setHover(points.reduce((best, _, i) => (near(i) < near(best) ? i : best), 0));
  }
  // The index can outlive a shorter series (range change), so clamp it.
  const hi = geo && hover !== null && !privacy ? Math.min(hover, points.length - 1) : null;
  const hp = hi !== null ? points[hi] : null;
  const hf = geo && hi !== null ? geo.x(hi) / W : 0;
  const plotLeft = (f: number) => `calc((100% - ${GUTTER_PX}px) * ${f})`;

  const first = points[0];
  const last = points[points.length - 1];
  const summary = geo && first && last && privacy
    ? `${label}: amounts hidden while privacy mode is on`
    : geo && first && last
    ? `${label}: ${aud(first.value)} on ${shortDate(first.date)} to ${aud(last.value)} on ${shortDate(last.date)}`
    : `${label}: not enough history yet`;

  return (
    <div ref={wrap} className="mh-chart" style={{ height: H }} role="img" aria-label={summary}
      data-interactive={geo ? "true" : undefined}
      onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden
        style={{ position: "absolute", left: 0, top: 0, width: `calc(100% - ${GUTTER_PX}px)`, height: H }}>
        <defs>
          <linearGradient id={`mh-fill-${gid}`} x1="0" x2="0" y1="0" y2="1">
            {/* chart/area top → bottom (DESIGN.md section 7) */}
            <stop offset="0%" stopColor="var(--mh-chart-fill)" />
            <stop offset="100%" stopColor="var(--mh-chart-fill-end)" />
          </linearGradient>
        </defs>
        {grid && [0.02, 0.25, 0.5, 0.75, 0.98].map((f) => (
          <line key={f} x1="0" x2={W} y1={f * H} y2={f * H} stroke="var(--mh-line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        ))}
        {geo && privacy ? (
          // Privacy mode: a flat line, so the shape gives nothing away (HEL-237).
          <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--mh-chart)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        ) : geo ? (
          <>
            <path d={geo.area} fill={`url(#mh-fill-${gid})`} />
            <path d={geo.line} fill="none" stroke="var(--mh-chart)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            {hi !== null && (
              <line x1={geo.x(hi)} x2={geo.x(hi)} y1="0" y2={H} stroke="var(--mh-line-strong)" vectorEffect="non-scaling-stroke" />
            )}
          </>
        ) : (
          <path d={`M0,${H * 0.7} C${W * 0.3},${H * 0.62} ${W * 0.6},${H * 0.6} ${W},${H * 0.2}`}
            fill="none" stroke="var(--mh-line-strong)" strokeWidth="2" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
        )}
      </svg>
      {geo && (
        <>
          {!hp && !privacy && <span aria-hidden className="mh-chart-dot" style={{ left: plotLeft(1), top: geo.lastY }} />}
          {axis && geo.ticks.map((t) => (
            <span key={t.y} aria-hidden className="mh-amount" style={{
              position: "absolute", right: 0, width: GUTTER_PX - 10, top: t.y, transform: "translateY(-50%)",
              fontSize: 12, color: "var(--mh-faint)", fontVariantNumeric: "tabular-nums", textAlign: "left",
            }}>{audTick(t.v, geo.span)}</span>
          ))}
        </>
      )}
      {geo && hp && <ChartBead left={plotLeft(hf)} fraction={hf} top={geo.y(hp.value)} date={hp.date} value={aud(hp.value)} />}
      {!geo && emptyMessage && <div className="mh-chart-empty">{emptyMessage}</div>}
    </div>
  );
}
