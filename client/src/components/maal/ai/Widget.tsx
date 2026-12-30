import type { ReactNode } from "react";
import type { WidgetSpec } from "@/lib/widgets.functions";
import { AreaChart } from "@/components/maal/home/AreaChart";
import { aud } from "@/components/maal/home/format";
import { MoneyChart, isMoneyChart } from "./MoneyChart";
import { Donut, StatCards, Table } from "@/components/maal/WidgetRenderer";

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Up to six month labels spread across the dates (Jul … Dec under the chart). */
function monthAxis(dates: string[]): string[] {
  const months: string[] = [];
  for (const d of dates) {
    const m = /^(\d{4})-(\d{2})/.exec(d);
    if (!m) continue;
    const label = MONTH[Number(m[2]) - 1];
    if (label && months[months.length - 1] !== label) months.push(label);
  }
  if (months.length <= 6) return months;
  const step = (months.length - 1) / 5;
  return Array.from({ length: 6 }, (_, i) => months[Math.round(i * step)]);
}

/**
 * A live widget inside an answer (Figma 371:1136): uppercase title, the latest
 * figure for trends, the chart and Add to Dashboard. Data is filled
 * server-side from the member's own records, never by the model.
 */
export function AiWidget({ widget, action }: { widget: WidgetSpec; action?: ReactNode }) {
  if (isMoneyChart(widget)) {
    return (
      <figure className="ai-widget ai-widget--chart">
        <figcaption className="ai-kicker">{widget.title}</figcaption>
        <MoneyChart widget={widget} action={action} />
      </figure>
    );
  }
  const line = widget.type === "line";
  const pts: number[] = line ? (widget.data?.points ?? []) : [];
  const dates: string[] = line ? (widget.data?.labels ?? []) : [];
  const currency = widget.data?.format === "currency";
  const latest = pts.length ? pts[pts.length - 1] : null;
  const axis = line ? monthAxis(dates) : [];
  return (
    <figure className="ai-widget">
      <div className="ai-widget-head">
        <div>
          <figcaption className="ai-kicker">{widget.title}</figcaption>
          {line && latest != null && (
            <p className="ai-widget-figure"><span className="mh-amount">{currency ? aud(latest) : latest.toLocaleString("en-AU")}</span></p>
          )}
        </div>
        {action}
      </div>
      {line && (
        <>
          <AreaChart axis={false} grid={false} height={88} label={widget.title}
            points={pts.map((v, i) => ({ date: dates[i] || String(i), value: Number(v) || 0 }))} />
          {axis.length > 1 && <div className="ai-axis" aria-hidden>{axis.map((m, i) => <span key={i}>{m}</span>)}</div>}
        </>
      )}
      {widget.type === "donut" && <Donut data={widget.data} />}
      {widget.type === "table" && <Table data={widget.data} />}
      {widget.type === "stat-cards" && <StatCards data={widget.data} />}
      {widget.type === "figures" && (
        <>
          <StatCards data={widget.data} />
          <details className="ai-figures-detail">
            <summary>How this is worked out</summary>
            <Table data={widget.data} />
          </details>
        </>
      )}
    </figure>
  );
}
