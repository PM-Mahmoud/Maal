import { createContext, useContext, useId, useRef, type ComponentType, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { FoldButton } from "./FoldButton";
import { setFolded, setSectionOpen, useFolded, useSectionOpen } from "./sides";
import "./side-panel.css";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean; strokeWidth?: number }>;

const InPanel = createContext(false);
/** True inside a SidePanel: cards there draw as folding sections. */
export const useInPanel = () => useContext(InPanel);

/**
 * A page's main column with its panel on the right (DESIGN.md section 5). The
 * panel holds the page's supporting figures as sections that fold to one line
 * each, and itself folds to a strip of icons and words. When there isn't room
 * for both, and on phones, the sections sit under the main column.
 */
export function PanelLayout({ panel, label = "Insights", children, className = "" }: {
  panel: ReactNode; label?: string; children: ReactNode; className?: string;
}) {
  const folded = useFolded("right");
  return (
    <div className={`pn-page ${className}`} data-folded={folded || undefined}>
      <div className="pn-main">{children}</div>
      <aside className="pn-side" id="page-panel" aria-label={label}>
        <div className="pn-list"><InPanel.Provider value={true}>{panel}</InPanel.Provider></div>
        <FoldButton side="right" />
      </aside>
    </div>
  );
}

/**
 * One section of the panel: a line with its title, and its figure and detail
 * under it when open. A closed line never shows a figure. In the folded panel it is a button in the strip, which
 * opens the panel at this section.
 */
export function PanelSection({ id, title, short, icon: IconEl, figure, figureNote, note, privateFigure = true, to, search, actions, open: initial = false, children }: {
  /** Stable name: remembers whether the section is open. */
  id: string;
  title: ReactNode;
  /** One word for the strip. */
  short: string;
  icon: Icon;
  /** The section's main figure, first in the open section. Leave it out when the detail already shows it. */
  figure?: ReactNode;
  /** A word or two after the figure, such as "left". */
  figureNote?: ReactNode;
  /** Small grey words after the title. Never a figure. */
  note?: ReactNode;
  /** The figure is the member's own money, so privacy mode hides it. */
  privateFigure?: boolean;
  /** The section's own page. */
  to?: string;
  search?: Record<string, unknown>;
  actions?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  const open = useSectionOpen(id, initial);
  const uid = useId();
  const head = useRef<HTMLButtonElement>(null);
  const hasFigure = figure !== undefined && figure !== null && figure !== "";
  return (
    <section className="pn-sec" data-open={open || undefined} aria-labelledby={`${uid}h`}>
      <button type="button" className="pn-strip" aria-label={`Open ${typeof title === "string" ? title : short}`}
        onClick={() => {
          setSectionOpen(id, true);
          setFolded("right", false);
          // After the panel has its full width again.
          window.setTimeout(() => {
            head.current?.focus({ preventScroll: true });
            head.current?.scrollIntoView({ block: "nearest" });
          }, 60);
        }}>
        {/* Folded, a section is its icon and one word. Figures show once the panel is open. */}
        <IconEl aria-hidden strokeWidth={1.75} />
        <span>{short}</span>
      </button>
      <h2 className="pn-head">
        <button ref={head} type="button" className="pn-tap" aria-expanded={open} aria-controls={`${uid}b`} onClick={() => setSectionOpen(id, !open)}>
          <IconEl className="pn-icon" aria-hidden strokeWidth={1.75} />
          <span className="pn-title" id={`${uid}h`}>{title}</span>
          {note && <span className="pn-note">{note}</span>}
          <span className="pn-gap" />
          <ChevronDown className="pn-chev" aria-hidden />
        </button>
      </h2>
      <div className="pn-body" id={`${uid}b`} hidden={!open}>
        {hasFigure && <p className="pn-fig"><span className={privateFigure ? "mh-amount" : undefined}>{figure}</span>{figureNote && <small>{figureNote}</small>}</p>}
        {children}
        {(to || actions) && (
          <div className="pn-foot">
            {to && (
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              <Link to={to} search={search as any} className="pn-more" aria-label={`Open ${typeof title === "string" ? title : short}`}>Open<ChevronRight aria-hidden /></Link>
            )}
            <span className="pn-gap" />
            {actions}
          </div>
        )}
      </div>
    </section>
  );
}
