// lib/widgets.functions.ts — dashboard widgets saved from Ask Maal.

import { handleUnauthenticated } from "@/integrations/api";

export type WidgetSpec = {
  id?: number;
  source: string;
  type: "donut" | "line" | "table" | "stat-cards" | "figures" | "compare" | "runway" | "bars" | "list";
  title: string;
  data: any;
  canSave?: boolean;
};

/** Fired on window once a widget is saved, so a Home that is already open shows it. */
export const WIDGET_SAVED_EVENT = "maal:widget-saved";
const WIDGET_REMOVED_EVENT = "maal:widget-removed";
const announce = (name: string, source: string) => window.dispatchEvent(new CustomEvent(name, { detail: source }));

async function throwServerError(r: Response, fallback: string): Promise<never> {
  // A 401 means the session is stale — recover it centrally instead of
  // surfacing a per-widget error.
  if (r.status === 401) handleUnauthenticated();
  let msg: string | undefined;
  try { msg = (await r.json())?.error; } catch { /* non-JSON body */ }
  throw new Error(msg || fallback);
}

export async function listWidgets(): Promise<WidgetSpec[]> {
  const r = await fetch("/api/v1/widgets", { credentials: "include" });
  // Throw (not silent []) so a failed load is distinguishable from a
  // confirmed-empty list at the call site.
  if (!r.ok) return throwServerError(r, "Could not load saved widgets.");
  const j = await r.json();
  return Array.isArray(j?.widgets) ? j.widgets : [];
}

/** "exists" when Home already has it: one source is one live widget, whatever its title. */
export async function addWidget(source: string, title?: string): Promise<"added" | "exists" | "failed"> {
  const r = await fetch("/api/v1/widgets", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, title }),
  });
  if (r.status === 401) handleUnauthenticated();
  if (!r.ok) return "failed";
  const existed = (await r.json().catch(() => null))?.existed === true;
  announce(WIDGET_SAVED_EVENT, source);
  return existed ? "exists" : "added";
}

export async function removeWidget(id: number, source: string): Promise<void> {
  const r = await fetch(`/api/v1/widgets/${id}`, { method: "DELETE", credentials: "include" });
  // Throw so an optimistically-removed widget can be restored when the
  // server-side delete actually failed.
  if (!r.ok) return throwServerError(r, "Could not remove widget.");
  announce(WIDGET_REMOVED_EVENT, source);
}

// ─── Which widgets are on Home ───────────────────────────────────────────────
// Loaded once for every chart in a chat, then kept in step with adds and
// removals, and loaded again on return to the tab in case another one changed
// it. Null until known.
let onHome: ReadonlySet<string> | null = null;
let changes = 0;
const watchers = new Set<() => void>();
const setOnHome = (next: ReadonlySet<string>) => { onHome = next; watchers.forEach((f) => f()); };

function onChanged(e: Event) {
  changes += 1;
  const next = new Set(onHome);
  const source = (e as CustomEvent<string>).detail;
  if (e.type === WIDGET_SAVED_EVENT) next.add(source); else next.delete(source);
  if (onHome) setOnHome(next);
}

async function loadOnHome(): Promise<void> {
  const before = changes;
  const list = await listWidgets().catch(() => null);
  if (!watchers.size) return;
  // Something was added or removed while this loaded, so the list may be old.
  if (before !== changes) return loadOnHome();
  if (list) setOnHome(new Set(list.map((w) => w.source)));
}

export const widgetsOnHome = {
  get: () => onHome,
  subscribe(f: () => void) {
    watchers.add(f);
    if (watchers.size === 1) {
      window.addEventListener(WIDGET_SAVED_EVENT, onChanged);
      window.addEventListener(WIDGET_REMOVED_EVENT, onChanged);
      window.addEventListener("focus", loadOnHome);
      void loadOnHome();
    }
    return () => {
      watchers.delete(f);
      if (watchers.size) return;
      window.removeEventListener(WIDGET_SAVED_EVENT, onChanged);
      window.removeEventListener(WIDGET_REMOVED_EVENT, onChanged);
      window.removeEventListener("focus", loadOnHome);
    };
  },
};
