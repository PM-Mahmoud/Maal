import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { GlassBar } from "./GlassBar";

/** The page's main figure, once it has scrolled under the header. */
type Docked = { label: string; value: string; change?: string; tone?: string };

let home: HTMLElement | null = null; // where the figure is on the page

let docked: Docked | null = null;
const listeners = new Set<() => void>();
function setDocked(next: Docked | null) {
  if (docked === next || (docked && next && JSON.stringify(docked) === JSON.stringify(next))) return;
  docked = next;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Keeps `figure` in the header while the element holding it is above the visible page. Null while there is none. */
export function useDockedFigure(ref: RefObject<HTMLElement | null>, figure: Docked | null) {
  const { label, value, change, tone } = figure ?? {};
  useEffect(() => {
    const el = ref.current;
    if (!el || !label || !value) return;
    home = el;
    // The header covers the top 72px: past it, the figure can no longer be read.
    const watch = new IntersectionObserver(([e]) => {
      setDocked(!e.isIntersecting && e.boundingClientRect.top < 72 ? { label, value, change, tone } : null);
    }, { rootMargin: "-72px 0px 0px 0px" });
    watch.observe(el);
    return () => { watch.disconnect(); setDocked(null); };
  }, [ref, label, value, change, tone]);
}

/** The figure in the header. Pressing it goes back to the top of the page. */
export function DockFigure() {
  const f = useSyncExternalStore(subscribe, () => docked, () => null);
  if (!f) return null;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <GlassBar className="as-figure">
      <button type="button" onClick={() => {
        // This button goes away: hand the focus to the figure itself.
        home?.setAttribute("tabindex", "-1");
        home?.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
      }} title="Back to top">
        <span className="sr-only">{f.label} </span>
        <b className="mh-amount">{f.value}</b>
        {f.change && <span className="as-figure-change mh-amount" data-tone={f.tone}>{f.change}</span>}
        <span className="sr-only">, back to top</span>
      </button>
    </GlassBar>
  );
}
