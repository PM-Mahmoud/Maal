export type ChartTipRow = {
  key: string;
  label: string;
  value: string;
  /** Dot colour, for charts with several series. */
  colour?: string;
  /** Money values blur in privacy mode (.mh-amount). */
  amount?: boolean;
};

/** "14 Nov 2026" from a YYYY-MM-DD (or ISO) date, read as a calendar day. */
export function tipDate(date: string) {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/**
 * Small white read-out shown beside a chart's hover hairline. `left` is a CSS
 * length for the hairline's position; the card flips to the left of the line
 * once it passes 60% of the plot so it never runs off the edge.
 */
export function ChartTip({ left, fraction, date, rows }: {
  left: string;
  fraction: number;
  date: string;
  rows: ChartTipRow[];
}) {
  return (
    <div className="mh-tip" aria-hidden style={{ left }} data-flip={fraction > 0.6 ? "true" : undefined}>
      <p className="mh-tip-date">{tipDate(date)}</p>
      {rows.map((r) => (
        <p key={r.key} className="mh-tip-row">
          {r.colour && <i style={{ background: r.colour }} />}
          <span>{r.label}</span>
          <b className={r.amount ? "mh-amount" : undefined}>{r.value}</b>
        </p>
      ))}
    </div>
  );
}
