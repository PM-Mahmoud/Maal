import type { ReactNode } from "react";
import "../nav/nav.css";
import "./page.css";

/**
 * Sticky Lora title bar for standalone app pages (HEL-196). Matches the
 * section-tab header and Coming soon pages; optional actions sit on the right.
 */
export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="mn-tabs mp-head">
      <div className="mp-head-row">
        <h1 className="mn-tabs-title mp-title">{title}</h1>
        {actions && <div className="mp-head-actions">{actions}</div>}
      </div>
    </header>
  );
}
