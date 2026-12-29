import { AreaChart } from "@/components/maal/AreaChart";
import type { WidgetSpec } from "@/lib/widgets.functions";
import { MoneyChart, isMoneyChart } from "@/components/maal/ai/MoneyChart";

// Monochrome donut segment shades (design system: charts are ink, not colour).
const DONUT_SHADES = ["var(--foreground)", "#6B6F76", "#9CA0A6", "#C7CACE", "#E2E4E6"];

export function Donut({ data }: { data: any }) {
  const segments: { label: string; value: number; valueLabel: string; pct: number }[] = data?.segments ?? [];
  // What is owed isn't a slice of what is owned, so it is listed under the ring's key.
  const owed: { label: string; valueLabel: string }[] = data?.owed ?? [];
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const R = 52, C = 2 * Math.PI * R, cx = 70, cy = 70;
  let offset = 0;
  return (
    <div className="flex items-center gap-5 flex-wrap">
      <svg viewBox="0 0 140 140" className="w-[140px] h-[140px] shrink-0" role="img" aria-label="Composition donut chart">
        <circle cx={cx} cy={cy} r={R} fill="none" stroke="var(--secondary)" strokeWidth="16" />
        {segments.map((s, i) => {
          const frac = s.value / total;
          const dash = frac * C;
          const el = (
            <circle key={i} cx={cx} cy={cy} r={R} fill="none" stroke={DONUT_SHADES[i % DONUT_SHADES.length]}
              strokeWidth="16" strokeDasharray={`${dash} ${C - dash}`} strokeDashoffset={-offset}
              transform={`rotate(-90 ${cx} ${cy})`} />
          );
          offset += dash;
          return el;
        })}
        <text x={cx} y={cy - 2} textAnchor="middle" className="fill-foreground mh-amount" style={{ fontSize: 13, fontWeight: 700 }}>
          {data?.totalLabel ?? ""}
        </text>
        <text x={cx} y={cy + 12} textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 8 }}>{data?.totalName ?? "total"}</text>
      </svg>
      <ul className="space-y-1.5 text-[12px] min-w-[140px]">
        {segments.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="size-2.5 rounded-[3px] shrink-0" style={{ background: DONUT_SHADES[i % DONUT_SHADES.length] }} />
            <span className="flex-1 truncate">{s.label}</span>
            <span className="tabular-nums text-muted-foreground"><span className="mh-amount">{s.valueLabel}</span> · {s.pct}%</span>
          </li>
        ))}
        {owed.map((s) => (
          <li key={s.label} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0" aria-hidden />
            <span className="flex-1 truncate">{s.label}</span>
            <span className="tabular-nums text-muted-foreground mh-amount">{s.valueLabel}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Table({ data }: { data: any }) {
  const columns: string[] = data?.columns ?? [];
  const rows: Record<string, any>[] = data?.rows ?? [];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        {data?.caption && (
          <caption className="text-[12px] text-muted-foreground mb-2 text-left">{data.caption}</caption>
        )}
        <thead>
          <tr className="text-left text-muted-foreground border-b border-border">
            {columns.map((c) => <th key={c} scope="col" className="py-1.5 pr-4 font-medium">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-border/50 last:border-0">
              {columns.map((c, ci) => <td key={c} className={`py-1.5 pr-4 tabular-nums${ci > 0 ? " mh-amount" : ""}`}>{String(row[c] ?? "")}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatCards({ data }: { data: any }) {
  const cards: { label: string; value: string }[] = data?.cards ?? [];
  return (
    <div className="grid grid-cols-3 gap-3">
      {cards.map((c, i) => (
        <div key={i} className="rounded-[var(--mh-radius-tile)] border border-border bg-background p-3">
          <p className="text-[10px] uppercase tracking-[0.12em] text-muted-foreground">{c.label}</p>
          <p className="text-[16px] font-bold tracking-display tabular-nums mt-0.5 mh-amount">{c.value}</p>
        </div>
      ))}
    </div>
  );
}

function Line({ data }: { data: any }) {
  const points: number[] = data?.points ?? [];
  const labels: string[] = data?.labels ?? [];
  const fmt = data?.format === "currency"
    ? (v: number) => "$" + Math.round(v).toLocaleString("en-AU")
    : undefined;
  return <AreaChart data={points} labels={labels} height={160} formatY={fmt} ariaLabel="Trend chart" />;
}

/** Renders an Ask Maal generative-UI widget (or a saved dashboard widget). */
export function WidgetRenderer({ widget, action }: { widget: WidgetSpec; action?: React.ReactNode }) {
  return (
    <div className="maal-widget rounded-[14px] border border-border bg-[var(--surface)] p-4 my-2">
      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <h4 className="maal-widget-title text-[13px] font-semibold tracking-display">{widget.title}</h4>
        {action}
      </div>
      {isMoneyChart(widget) && <MoneyChart widget={widget} />}
      {widget.type === "donut" && <Donut data={widget.data} />}
      {widget.type === "table" && <Table data={widget.data} />}
      {widget.type === "stat-cards" && <StatCards data={widget.data} />}
      {widget.type === "line" && !isMoneyChart(widget) && <Line data={widget.data} />}
    </div>
  );
}
