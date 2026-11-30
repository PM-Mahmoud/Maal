import { useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { usePrivacy } from "@/components/maal/home/prefs";
import { aud, audCents, pct, shortDate } from "./format";

const W = 1000;
const AXIS_PX = 56;

export type Line = { key: string; label: string; colour: string; points: { date: string; v: number }[] };

const ts = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).getTime();

/**
 * Time-scaled chart for the Portfolio card.
 * mode "value": one area series in AUD. mode "compare": several % lines
 * rebased to 0 at the range start, with a dashed zero line.
 * Hover (or touch) shows a tooltip with the date and each series' value.
 */
export function InvestChart({ mode, lines, height = 230, label, emptyMessage }: {
  mode: "value" | "compare";
  lines: Line[];
  height?: number;
  label: string;
  emptyMessage: string;
}) {
  const gid = useId().replace(/:/g, "");
  const privacy = usePrivacy();
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null); // time (ms)
  const H = height;
  const pad = 10;
  const drawn = lines.filter((l) => l.points.length > 1);

  const geo = useMemo(() => {
    if (!drawn.length) return null;
    const all = drawn.flatMap((l) => l.points);
    const t0 = Math.min(...all.map((p) => ts(p.date)));
    const t1 = Math.max(...all.map((p) => ts(p.date)));
    let min = Math.min(...all.map((p) => p.v));
    let max = Math.max(...all.map((p) => p.v));
    if (mode === "compare") { min = Math.min(min, 0); max = Math.max(max, 0); }
    if (min === max) { const d = Math.max(1, Math.abs(min) * 0.05); min -= d; max += d; }
    const span = max - min;
    min -= span * 0.06; max += span * 0.06;
    const x = (t: number) => (t1 === t0 ? W : ((t - t0) / (t1 - t0)) * W);
    const y = (v: number) => pad + (1 - (v - min) / (max - min)) * (H - pad * 2);
    const paths = drawn.map((l) => {
      const d = l.points.map((p, i) => `${i ? "L" : "M"}${x(ts(p.date)).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
      return { key: l.key, colour: l.colour, d, area: `${d} L${x(ts(l.points[l.points.length - 1].date)).toFixed(1)},${H} L${x(ts(l.points[0].date)).toFixed(1)},${H} Z` };
    });
    const ticks = [0, 1, 2, 3, 4].map((k) => {
      const v = max - ((max - min) * k) / 4;
      return { v, top: y(v) };
    });
    return { t0, t1, x, y, paths, ticks, zero: y(0) };
  }, [drawn, mode, H]);

  function onMove(e: PointerEvent<HTMLDivElement>) {
    if (!geo || !wrap.current) return;
    const rect = wrap.current.getBoundingClientRect();
    const plotW = rect.width - AXIS_PX;
    const f = Math.min(1, Math.max(0, (e.clientX - rect.left) / plotW));
    setHover(geo.t0 + f * (geo.t1 - geo.t0));
  }

  // Nearest point at or before the hovered time, per line.
  const tip = useMemo(() => {
    if (hover === null || !geo) return null;
    const rows = drawn.map((l) => {
      let best = l.points[0];
      for (const p of l.points) { if (ts(p.date) <= hover + 43200000) best = p; else break; }
      return { key: l.key, label: l.label, colour: l.colour, p: best };
    });
    const anchor = rows[0].p;
    return { rows, date: anchor.date, left: (geo.x(ts(anchor.date)) / W) * 100 };
  }, [hover, geo, drawn]);

  const fmt = (v: number) => (mode === "compare" ? pct(v, true) : aud(v));
  const first = drawn[0]?.points[0];
  const last = drawn[0]?.points[drawn[0].points.length - 1];
  const summary = !geo ? `${label}: not enough history yet`
    : privacy && mode === "value" ? `${label}: amounts hidden while privacy mode is on`
    : `${label}: ${fmt(first!.v)} on ${shortDate(first!.date)} to ${fmt(last!.v)} on ${shortDate(last!.date)}`;

  return (
    <div ref={wrap} className="iv-chart" style={{ height: H }} role="img" aria-label={summary}
      onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden
        style={{ position: "absolute", left: 0, top: 0, width: `calc(100% - ${AXIS_PX}px)`, height: H }}>
        <defs>
          <linearGradient id={`iv-fill-${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--iv-line)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--iv-line)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {(geo?.ticks || [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => ({ top: f * H, v: 0 }))).map((t, i) => (
          <line key={i} x1="0" x2={W} y1={t.top} y2={t.top} stroke="var(--mh-line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        ))}
        {geo && mode === "compare" && (
          <line x1="0" x2={W} y1={geo.zero} y2={geo.zero} stroke="var(--mh-line-strong)" vectorEffect="non-scaling-stroke" />
        )}
        {geo?.paths.map((p, i) => (
          <g key={p.key}>
            {mode === "value" && i === 0 && <path d={p.area} fill={`url(#iv-fill-${gid})`} />}
            <path d={p.d} fill="none" stroke={mode === "value" ? "var(--iv-line)" : p.colour}
              strokeWidth={i === 0 ? 2.2 : 1.6} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        ))}
        {tip && <line x1={(tip.left / 100) * W} x2={(tip.left / 100) * W} y1="0" y2={H} stroke="var(--mh-line-strong)" vectorEffect="non-scaling-stroke" />}
      </svg>
      {geo && (
        <div className="iv-axis" aria-hidden>
          {geo.ticks.map((t, i) => (
            <span key={i} style={{ top: t.top }} className={mode === "value" ? "mh-amount" : undefined}>
              {mode === "compare" ? `${Math.round(t.v * 10) / 10}%` : aud(t.v)}
            </span>
          ))}
        </div>
      )}
      {geo && last && !tip && (
        <span className="iv-dot" aria-hidden style={{
          left: `calc((100% - ${AXIS_PX}px) * ${geo.x(ts(last.date)) / W})`, top: geo.y(last.v),
          background: mode === "value" ? "var(--iv-line)" : drawn[0].colour,
        }} />
      )}
      {tip && (
        <div className="iv-tip" style={{ left: `calc((100% - ${AXIS_PX}px) * ${tip.left / 100})` }} data-flip={tip.left > 60 ? "true" : undefined}>
          <p className="iv-tip-date">{new Date(`${tip.date}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}</p>
          {tip.rows.map((r) => (
            <p key={r.key} className="iv-tip-row">
              {mode === "compare" && <i style={{ background: r.colour }} />}
              <span>{mode === "compare" ? r.label : "Balance"}</span>
              <b className={mode === "value" ? "mh-amount" : undefined}>{mode === "compare" ? pct(r.p.v, true) : audCents(r.p.v)}</b>
            </p>
          ))}
        </div>
      )}
      {!geo && <div className="mh-chart-empty">{emptyMessage}</div>}
    </div>
  );
}
