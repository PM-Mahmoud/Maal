import { useEffect, useSyncExternalStore } from "react";
import { setAmountsHidden } from "../../../../../shared/privacy-amounts.mjs";

/**
 * Small persisted Home preferences (per browser, via localStorage):
 *   - privacy mode   `maal-privacy` = "on" — same key and `html[data-privacy="on"]`
 *     attribute the EJS dashboard used, so the concept carries across. Amounts
 *     marked `.mh-amount` are blurred app-wide by home.css while it's on, and
 *     named "Hidden" for screen readers by shared/privacy-amounts.mjs.
 *   - view           `maal.view` = "simple" or "full" (absent = Full), mirrored to
 *     `html[data-view="simple"]`. Simple hides, and never removes: what is Full
 *     only is marked `level: "full"` in nav/sections.ts or reads useView().
 *   - graph hidden   `maal.home.graphHidden` = "1"
 *   - account filter `maal.home.accountFilter` = JSON string[] of account ids
 *     (absent = all accounts).
 * Every read/write is wrapped: storage can be unavailable (private mode).
 */

type Listener = () => void;
const listeners = new Set<Listener>();
function emit() { listeners.forEach((l) => l()); }
function subscribe(l: Listener) {
  listeners.add(l);
  const onStorage = () => l();
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* storage unavailable — state still applies for this session */ }
  emit();
}

const PRIVACY_KEY = "maal-privacy";
const GRAPH_KEY = "maal.home.graphHidden";
const FILTER_KEY = "maal.home.accountFilter";

function applyPrivacyAttr(on: boolean) {
  if (typeof document === "undefined") return;
  if (on) document.documentElement.setAttribute("data-privacy", "on");
  else document.documentElement.removeAttribute("data-privacy");
  setAmountsHidden(on);
}

export function initPrivacy() {
  applyPrivacyAttr(read(PRIVACY_KEY) === "on");
}

export function setPrivacy(on: boolean) {
  applyPrivacyAttr(on);
  write(PRIVACY_KEY, on ? "on" : null);
}

export function usePrivacy(): boolean {
  return useSyncExternalStore(subscribe, () => read(PRIVACY_KEY) === "on", () => false);
}

export type View = "simple" | "full";
const VIEW_LEVEL_KEY = "maal.view";
const VIEW_TOLD_KEY = "maal.view.told";
const getView = (): View => (read(VIEW_LEVEL_KEY) === "simple" ? "simple" : "full");

function applyViewAttr(view: View) {
  if (typeof document === "undefined") return;
  if (view === "simple") document.documentElement.setAttribute("data-view", "simple");
  else document.documentElement.removeAttribute("data-view");
}

export function setView(view: View) {
  applyViewAttr(view);
  write(VIEW_LEVEL_KEY, view);
}

/** The view chosen in this browser, or null when nobody has chosen yet. */
export function chosenView(): View | null {
  const v = read(VIEW_LEVEL_KEY);
  return v === "simple" || v === "full" ? v : null;
}

/** Simple or Full (the default). Another tab's choice arrives here too, so the attribute follows it. */
export function useView(): View {
  const view = useSyncExternalStore(subscribe, getView, () => "full" as const);
  useEffect(() => applyViewAttr(view), [view]);
  return view;
}

/** True once per browser: the first time Simple is on, a notice says how to go back. */
export function firstTimeSimple(): boolean {
  if (read(VIEW_TOLD_KEY) === "1") return false;
  write(VIEW_TOLD_KEY, "1");
  return read(VIEW_TOLD_KEY) === "1";
}

export function setGraphHidden(hidden: boolean) {
  write(GRAPH_KEY, hidden ? "1" : null);
}

export function useGraphHidden(): boolean {
  return useSyncExternalStore(subscribe, () => read(GRAPH_KEY) === "1", () => false);
}

/** null = all accounts. */
export function setAccountFilter(ids: string[] | null) {
  write(FILTER_KEY, ids ? JSON.stringify(ids) : null);
}

// useSyncExternalStore needs a stable snapshot: cache by raw string.
let filterRaw: string | null = null;
let filterParsed: string[] | null = null;
function readFilter(): string[] | null {
  const raw = read(FILTER_KEY);
  if (raw === filterRaw) return filterParsed;
  filterRaw = raw;
  try {
    const v = raw ? JSON.parse(raw) : null;
    filterParsed = Array.isArray(v) ? v.filter((x) => typeof x === "string") : null;
  } catch { filterParsed = null; }
  return filterParsed;
}

export function useAccountFilter(): string[] | null {
  return useSyncExternalStore(subscribe, readFilter, () => null);
}

// Net worth card: "Include investments" (default on) and a custom chart
// start date (YYYY-MM-DD, absent = all history).
const INVEST_KEY = "maal.home.excludeInvestments";
const START_KEY = "maal.home.startDate";

export function setIncludeInvestments(on: boolean) {
  write(INVEST_KEY, on ? null : "1");
}
export function useIncludeInvestments(): boolean {
  return useSyncExternalStore(subscribe, () => read(INVEST_KEY) !== "1", () => true);
}
export function setStartDate(date: string | null) {
  write(START_KEY, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null);
}
export function useStartDate(): string | null {
  return useSyncExternalStore(subscribe, () => read(START_KEY), () => null);
}

/** Whose money Home shows: "both" (default) or "me". Only used while an account is the partner's own. */
const WHO_KEY = "maal.home.whose";
export function setWhose(who: "me" | "both") {
  write(WHO_KEY, who === "me" ? "me" : null);
}
export const getWhose = (): "me" | "both" => (read(WHO_KEY) === "me" ? "me" : "both");
export function useWhose(): "me" | "both" {
  return useSyncExternalStore(subscribe, getWhose, () => "both");
}

/** Home's Mine or Together, kept as the household it was chosen for, so a new one starts on Mine. */
const TOGETHER_KEY = "maal.home.together";
export function setTogether(householdId: string | null) {
  write(TOGETHER_KEY, householdId);
}
export function useTogether(householdId: string | undefined): boolean {
  return useSyncExternalStore(subscribe, () => !!householdId && read(TOGETHER_KEY) === householdId, () => false);
}

/** Dismissed Home cards (Forest score promo …), per browser. */
export function dismissCard(key: string) {
  write(`maal.home.dismissed.${key}`, "1");
}
export function useCardDismissed(key: string): boolean {
  return useSyncExternalStore(subscribe, () => read(`maal.home.dismissed.${key}`) === "1", () => false);
}

/** Accounts tab grouping (Figma page 22): by type is the default. */
const VIEW_KEY = "maal.home.accountsView";
export function setAccountsView(view: "institution" | "type") {
  write(VIEW_KEY, view === "institution" ? "institution" : null);
}
export function useAccountsView(): "institution" | "type" {
  return useSyncExternalStore(subscribe, () => (read(VIEW_KEY) === "institution" ? "institution" : "type"), () => "type");
}
