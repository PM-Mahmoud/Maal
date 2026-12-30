import type { ReactNode } from "react";
import { Info } from "lucide-react";
import "./more-text.css";

/**
 * Keeps the first look short: `lead` is always shown, `children` open on
 * request under a "More" toggle. Uses <details>, so it works by keyboard and
 * screen reader with no script, and the text reflows at any width.
 * Don't put the mandatory disclaimer or a required warning in `children`:
 * those stay visible.
 */
export function MoreText({ lead, children, className = "" }: { lead: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`mh-more ${className}`.trim()}>
      <p className="mh-more-lead">{lead}</p>
      {children ? (
        <details className="mh-more-details">
          <summary><span className="mh-more-open">More</span><span className="mh-more-close">Less</span></summary>
          <div className="mh-more-body">{children}</div>
        </details>
      ) : null}
    </div>
  );
}

/** A hint of a few words with the reasoning one tap away: "Jewellery you wear often is optional. Why?" */
export function Why({ hint, label = "Why?", id, children }: { hint: ReactNode; label?: string; id?: string; children: ReactNode }) {
  return (
    <details className="mh-explain mh-why">
      <summary><span><span id={id}>{hint}</span> <span className="mh-why-label">{label}</span></span></summary>
      <div>{children}</div>
    </details>
  );
}

/** A longer explanation behind its own short label ("What counts"), closed until asked for. */
export function Explain({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="mh-explain">
      <summary><Info aria-hidden />{label}</summary>
      <div>{children}</div>
    </details>
  );
}
