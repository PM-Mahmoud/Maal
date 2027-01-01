import type { ComponentType, ReactNode } from "react";
import "./intro.css";

export type IntroBenefit = { icon: ComponentType<{ "aria-hidden"?: boolean; strokeWidth?: number }>; title: string; text: string };

/**
 * What a page shows before it has anything of the member's (DESIGN.md section 5):
 * a headline, one line, one button, and an example of what will be there.
 * Open on the page like every other section: no photo, no dark panel.
 */
export function Intro({ id, badge, title, text, actions, note, example, benefits }: {
  id: string;
  badge?: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  /** One `it-btn`, and at most one `it-btn it-btn--quiet` beside it. */
  actions: ReactNode;
  note?: ReactNode;
  example?: ReactNode;
  benefits?: IntroBenefit[];
}) {
  return (
    <div className="it">
      <section className="it-top" aria-labelledby={`${id}-title`}>
        <div className="it-words">
          {badge && <span className="it-badge">{badge}</span>}
          <h2 id={`${id}-title`} className="it-title">{title}</h2>
          {text && <p className="it-text">{text}</p>}
          <div className="it-actions">{actions}</div>
          {note && <p className="it-note">{note}</p>}
        </div>
        {example}
      </section>
      {benefits && (
        <ul className="it-benefits" aria-label="Benefits">
          {benefits.map(({ icon: Icon, title: t, text: d }) => (
            <li key={t}><Icon aria-hidden strokeWidth={1.75} /><div><h3>{t}</h3><p>{d}</p></div></li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Made-up figures, always marked "Example". */
export function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <figure className="it-ex" aria-label={`Example: ${title}`}>
      <figcaption><span>{title}</span><span className="it-badge">Example</span></figcaption>
      {children}
    </figure>
  );
}

export function ExampleFigure({ value, note }: { value: string; note?: string }) {
  return <p className="it-fig">{value}{note && <small>{note}</small>}</p>;
}

/** Name, amount and, with `pct`, a thin bar. */
export function ExampleRows({ rows }: { rows: { label: string; value: string; pct?: number }[] }) {
  return (
    <dl className="it-rows">
      {rows.map((r) => (
        <div key={r.label}>
          <dt>{r.label}</dt><dd>{r.value}</dd>
          {r.pct !== undefined && <dd className="it-bar" aria-hidden><i style={{ width: `${r.pct}%` }} /></dd>}
        </div>
      ))}
    </dl>
  );
}

/** A small line chart. `points` run left to right; only their shape matters. */
export function ExampleLine({ points, axis }: { points: number[]; axis?: string[] }) {
  const w = 320, h = 96, top = Math.max(...points), low = Math.min(...points);
  const d = points.map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * w).toFixed(1)},${(4 + (1 - (p - low) / (top - low)) * (h - 12)).toFixed(1)}`).join("");
  return (
    <div className="it-line" aria-hidden>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
        <path d={`${d}L${w},${h}L0,${h}Z`} className="it-line-fill" />
        <path d={d} className="it-line-path" vectorEffect="non-scaling-stroke" />
      </svg>
      {axis && <div className="it-axis">{axis.map((a) => <span key={a}>{a}</span>)}</div>}
    </div>
  );
}
