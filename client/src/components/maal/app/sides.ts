import { useEffect, useSyncExternalStore } from "react";

/**
 * The two sides of the app frame: the sidebar on the left and the page's own
 * panel on the right. Each folds to a slim strip from its round button in the
 * header, and stays that way across pages and visits (per browser).
 */
export type Side = "left" | "right";

const KEYS: Record<Side, string> = { left: "maal.sidebar.collapsed", right: "maal.panel.collapsed" };
const SECTIONS_KEY = "maal.panel.sections";

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

function readFolded(side: Side) {
  try { return localStorage.getItem(KEYS[side]) === "1"; } catch { return false; }
}
const folded: Record<Side, boolean> = { left: readFolded("left"), right: readFolded("right") };

export function setFolded(side: Side, value: boolean) {
  if (folded[side] === value) return;
  folded[side] = value;
  try { localStorage.setItem(KEYS[side], value ? "1" : "0"); } catch { /* storage unavailable: kept for this visit */ }
  emit();
}
export function useFolded(side: Side) {
  return useSyncExternalStore(subscribe, () => folded[side], () => false);
}

/* ---------- Is there a panel on this page? (the header shows its button only then) ---------- */
let panels = 0;
export function useAnnouncePanel() {
  useEffect(() => {
    panels += 1; emit();
    return () => { panels -= 1; emit(); };
  }, []);
}
export function useHasPanel() {
  return useSyncExternalStore(subscribe, () => panels > 0, () => false);
}

/* ---------- Which panel sections are open ---------- */
function readSections(): Record<string, boolean> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, boolean>) : {};
  } catch { return {}; }
}
let sections = readSections();
export function setSectionOpen(id: string, open: boolean) {
  sections = { ...sections, [id]: open };
  try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(sections)); } catch { /* storage unavailable */ }
  emit();
}
export function useSectionOpen(id: string, initial: boolean) {
  const saved = useSyncExternalStore(subscribe, () => sections[id], () => undefined);
  return typeof saved === "boolean" ? saved : initial;
}
