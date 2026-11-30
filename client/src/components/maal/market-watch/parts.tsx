import { useId, useState } from "react";
import { Star } from "lucide-react";
import { tone } from "./api";

/** Company logo with a lettered fallback when there is no image (or it fails). */
export function SymbolLogo({ symbol, logo, size = "md", mine }: { symbol: string; logo?: string | null; size?: "sm" | "md" | "lg"; mine?: boolean }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="mw-logo" data-size={size} data-mine={mine ? "true" : undefined} aria-hidden>
      {logo && !broken ? <img src={logo} alt="" loading="lazy" onError={() => setBroken(true)} /> : symbol.replace(/^[^A-Z0-9]+/i, "").slice(0, 1)}
    </span>
  );
}

export function StarButton({ symbol, on, busy, onToggle }: { symbol: string; on: boolean; busy?: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="mw-star" aria-pressed={on} disabled={busy} onClick={onToggle}
      aria-label={on ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`} title={on ? "Remove from watchlist" : "Add to watchlist"}>
      <Star aria-hidden />
    </button>
  );
}

export function PctChip({ value, text }: { value: number | null | undefined; text: string }) {
  return <span className="mw-chip" data-tone={tone(value)}>{text}</span>;
}

/** Filled sparkline for the glance tiles: red when the series fell, green when it rose. */
export function MiniArea({ data, label }: { data: number[]; label: string }) {
  const id = useId().replace(/:/g, "");
  if (data.length < 2) return <div className="mh-chart-empty" style={{ height: "100%", display: "grid", placeItems: "center", fontSize: 12 }}>Not enough history yet</div>;
  const w = 200;
  const h = 84;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * w, 4 + (1 - (v - min) / span) * (h - 8)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = data[data.length - 1] >= data[0];
  const colour = up ? "var(--mw-up)" : "var(--mw-down)";
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={label}>
      <defs>
        <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={colour} stopOpacity=".28" />
          <stop offset="100%" stopColor={colour} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#g${id})`} />
      <path d={line} fill="none" stroke={colour} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function Skel({ h = 16, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="mh-skel" style={{ height: h, width: w }} aria-hidden />;
}
