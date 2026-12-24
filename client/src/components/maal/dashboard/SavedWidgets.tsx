import { useEffect, useRef, useState } from "react";
import { X, MessageCircle } from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { WIDGET_SAVED_EVENT, listWidgets, removeWidget, type WidgetSpec } from "@/lib/widgets.functions";
import { WidgetRenderer } from "@/components/maal/WidgetRenderer";

/**
 * Widgets the user saved from Ask Maal, re-rendered live from their data.
 * `/app#saved` scrolls here, once `ready` says the cards above have loaded.
 */
export function SavedWidgets({ ready }: { ready: boolean }) {
  const [widgets, setWidgets] = useState<WidgetSpec[]>([]);
  const [loaded, setLoaded] = useState(false);

  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // Load on arrival, and again when a widget is added from the chat over Home.
  useEffect(() => {
    let latest = 0;
    const load = () => {
      const mine = ++latest;
      listWidgets()
        .then((w) => { if (mine === latest) { setWidgets(w); setLoaded(true); } })
        .catch(() => { if (mine === latest) setLoaded(true); });
    };
    load();
    window.addEventListener(WIDGET_SAVED_EVENT, load);
    return () => { latest = -1; window.removeEventListener(WIDGET_SAVED_EVENT, load); };
  }, []);

  const shown = loaded && widgets.length > 0;
  // Once per visit: Home reloads its data later, and must not jump back here.
  const arrived = useRef(false);
  useEffect(() => {
    if (hash !== "saved") { arrived.current = false; return; }
    if (arrived.current || !ready || !shown) return;
    arrived.current = true;
    section.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, [hash, ready, shown]);

  async function onRemove({ id, source }: WidgetSpec) {
    if (!id) return;
    // Optimistic remove; restore (at the original position) if the server
    // delete fails so the UI never claims a widget is gone when it isn't.
    const idx = widgets.findIndex((w) => w.id === id);
    const removed = idx >= 0 ? widgets[idx] : undefined;
    setWidgets((ws) => ws.filter((w) => w.id !== id));
    try {
      await removeWidget(id, source);
    } catch {
      if (removed) setWidgets((ws) => {
        const next = [...ws];
        next.splice(Math.min(idx, next.length), 0, removed);
        return next;
      });
    }
  }

  // Hide the section entirely until we know there's something to show.
  if (!shown) return null;

  return (
    <section ref={section} id="saved" className="hp-saved" aria-labelledby="mh-saved-label">
      <div className="flex items-center gap-2 mb-3">
        <MessageCircle className="size-4 mh-muted" aria-hidden />
        <h2 ref={heading} tabIndex={-1} id="mh-saved-label" className="outline-none mh-card-label m-0 font-normal">Saved from Ask HelloMaal</h2>
        <Link to="/app/advisor" className="ml-auto mh-small mh-muted hover:underline">Open Ask HelloMaal →</Link>
      </div>
      <div className="grid md:grid-cols-2 gap-5">
        {widgets.map((w) => (
          <WidgetRenderer
            key={w.id}
            widget={w}
            action={
              <button onClick={() => onRemove(w)} aria-label="Remove widget" className="mh-close">
                <X className="size-3.5" />
              </button>
            }
          />
        ))}
      </div>
    </section>
  );
}
