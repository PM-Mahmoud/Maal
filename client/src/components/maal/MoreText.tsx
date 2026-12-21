import type { ReactNode } from "react";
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
