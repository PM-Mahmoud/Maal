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
 * Tracker for a chart with one line: a small glass bead on the exact point,
 * with the date and amount under the plot so nothing covers the graph.
 * `left` and `top` are the point's position inside the chart.
 */
export function ChartBead({ left, fraction, top, date, value, note }: {
  left: string;
  fraction: number;
  top: number;
  date: string;
  value: string;
  /** A second figure, for what the line is compared with. */
  note?: { label: string; value: string };
}) {
  return (
    <>
      <span aria-hidden className="mh-bead" style={{ left, top }} />
      <span aria-hidden className="mh-bead-read" style={{ left, translate: `${-fraction * 100}% 0` }}>
        {tipDate(date)}<b className="mh-amount">{value}</b>
        {note && <span className="mh-bead-note">{note.label} <span className="mh-amount">{note.value}</span></span>}
      </span>
    </>
  );
}

/**
 * Glass read-out for charts that compare several lines, beside the hover
 * hairline. `left` is a CSS length for the hairline's position; the card flips
 * to the left of the line once it passes 60% of the plot so it never runs off
 * the edge.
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
