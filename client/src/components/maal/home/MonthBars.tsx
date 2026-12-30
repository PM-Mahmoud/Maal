import type { CSSProperties } from "react";
import { audCompact } from "./format";
import { usePrivacy } from "./prefs";
import "./month-bars.css";

export type MonthBar = {
  key: string;
  /** Under the bar: "Dec". */
  label: string;
  /** Read out: "December 2026". */
  name: string;
  value: number;
};

/**
 * One wide rounded bar per month, the chosen one in solid green and the rest
 * in sage, with an optional dashed average (DESIGN.md section 7). Pressing a
 * bar chooses its month; the page shows that month's figures, so the chart
 * only labels the bar being pointed at. Hidden amounts make every bar the
 * same height.
 */
export function MonthBars({ bars, selected, onSelect, average, label, format, height = 168 }: {
  bars: MonthBar[];
  selected: string | null;
  onSelect: (key: string) => void;
  average?: number | null;
  /** What the bars show, for screen readers. */
  label: string;
  format: (n: number) => string;
  height?: number;
}) {
  const privacy = usePrivacy();
  const values = bars.map((b) => (privacy ? 1 : b.value));
  const line = privacy ? null : average || null;
  const top0 = Math.max(0, ...values, line ?? 0);
  const lo = Math.min(0, ...values, line ?? 0);
  // Nothing in any month: the stubs sit on the floor, not at the top.
  const hi = top0 === 0 && lo === 0 ? 1 : top0;
  const span = hi - lo;
  const top = (v: number) => ((hi - v) / span) * 100;
  return (
    <div className="mb" role="group" aria-label={label} style={{ "--mb-h": `${height}px`, "--mb-n": bars.length } as CSSProperties}>
      <div className="mb-plot">
        {bars.map((b, i) => {
          const v = values[i];
          const on = b.key === selected;
          return (
            <button key={b.key} type="button" className="mb-col" aria-pressed={on} onClick={() => onSelect(b.key)}
              aria-label={`${b.name}: ${privacy ? "amount hidden" : format(b.value)}`}>
              <i className="mb-bar" data-neg={v < 0 || undefined} data-none={v === 0 || undefined}
                style={{ top: `${top(Math.max(v, 0))}%`, height: `${(Math.abs(v) / span) * 100}%` }} aria-hidden />
              {!on && !privacy && <span className="mb-val" style={{ top: `${top(Math.max(v, 0))}%` }} aria-hidden>{format(b.value)}</span>}
            </button>
          );
        })}
        {line !== null && <div className="mb-avg" style={{ top: `${top(line)}%` }}><span>{audCompact(line)} average</span></div>}
      </div>
      <div className="mb-x" aria-hidden>{bars.map((b) => <span key={b.key} data-on={b.key === selected || undefined}>{b.label}</span>)}</div>
    </div>
  );
}

/** "Dec", or "Jan ’27" where the year turns. */
export function monthBarLabel(year: number, month: number) {
  const m = new Date(year, month, 1).toLocaleDateString("en-AU", { month: "short" });
  return month === 0 ? `${m} ’${String(year).slice(2)}` : m;
}
export const monthBarName = (year: number, month: number) => new Date(year, month, 1).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
