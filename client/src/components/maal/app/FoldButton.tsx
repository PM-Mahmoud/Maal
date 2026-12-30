import { setFolded, useFolded, type Side } from "./sides";

/**
 * Folds and opens one side of the frame. It sits on that side, and its icon shows the side filled while it is open.
 * The sidebar's is an icon beside the logo; the page panel's is the last line of the panel, in words.
 */
export function FoldButton({ side }: { side: Side }) {
  const folded = useFolded(side);
  const label = side === "left" ? (folded ? "Keep sidebar open" : "Fold sidebar") : (folded ? "Show panel" : "Hide panel");
  return (
    <button type="button" className={`as-fold as-fold--${side}`} onClick={() => setFolded(side, !folded)} aria-expanded={!folded}
      aria-controls={side === "left" ? "app-sidebar" : "page-panel"} aria-label={label} title={side === "left" ? label : undefined}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden>
        <rect x="3.5" y="4.5" width="17" height="15" rx="4" />
        {side === "left"
          ? <rect x="6.25" y="7.25" width={folded ? 1.5 : 4.5} height="9.5" rx={folded ? 0.75 : 1.5} fill="currentColor" stroke="none" />
          : <rect x={folded ? 16.25 : 13.25} y="7.25" width={folded ? 1.5 : 4.5} height="9.5" rx={folded ? 0.75 : 1.5} fill="currentColor" stroke="none" />}
      </svg>
      {side === "right" && <span>{folded ? "Show" : label}</span>}
    </button>
  );
}
