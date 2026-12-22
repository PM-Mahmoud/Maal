// HelloMaal AI (Figma page 27): shared client state for the drawer, the full
// page, the ⌘/ quick ask and the card sparkles. Network calls live in
// @/lib/advisor.functions (threads, send, feedback) and
// @/lib/advisor-memory.functions (Personalise). Pure helpers are in
// shared/ai-chats.mjs (tested).
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  createThread, deleteThread, listThreads, renameThread, setThreadFavourite, type Thread,
} from "@/lib/advisor.functions";
import { getUsage } from "@/lib/usage.functions";
import { supabaseAuth } from "@/integrations/api";
import { nextReset } from "../../../../../shared/ai-chats.mjs";

// ─── Opening HelloMaal AI from anywhere ─────────────────────────────────────
export const OPEN_AI_EVENT = "maal:open-advisor";

/** The small card an insight chat starts with ("Net worth · $184,320 · +$2,140 this month"). */
export type AiContext = { label: string; value?: string; note?: string };
export type OpenDetail = { threadId?: string | null; question?: string; context?: AiContext };

/**
 * Open HelloMaal AI: the drawer on every page, or the full page when you are
 * already on /app/advisor.
 *   openAdvisorPopup()                         new chat
 *   openAdvisorPopup({ threadId })             a saved chat
 *   openAdvisorPopup({ question, context })    ask now (context = insight card)
 */
export function openAdvisorPopup(detail: OpenDetail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenDetail>(OPEN_AI_EVENT, { detail }));
}

// ─── New-chat hand-off: the question is sent once the chat view mounts ──────
const AUTOSEND = (id: string) => `maal_autosend_${id}`;

export function stashAutosend(threadId: string, question: string, context?: AiContext) {
  try { localStorage.setItem(AUTOSEND(threadId), JSON.stringify({ question, context: context ?? null })); } catch { /* storage unavailable */ }
}

export function takeAutosend(threadId: string): { question: string; context: AiContext | null } | null {
  let raw: string | null = null;
  try { raw = localStorage.getItem(AUTOSEND(threadId)); localStorage.removeItem(AUTOSEND(threadId)); } catch { return null; }
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    if (j && typeof j.question === "string") return { question: j.question, context: j.context && typeof j.context.label === "string" ? j.context : null };
  } catch { /* an older plain-text hand-off */ }
  return { question: raw, context: null };
}

/** Create a chat and hand it the first question. Returns the new chat. */
export async function startChat(question: string, context?: AiContext): Promise<Thread> {
  const t = await threads.create();
  stashAutosend(t.id, question, context);
  return t;
}

// ─── Chat list store (shared by the drawer and the full page) ───────────────
type ThreadsState = { threads: Thread[] | null; failed: boolean };
let tState: ThreadsState = { threads: null, failed: false };
const tSubs = new Set<() => void>();
const tEmit = (next: ThreadsState) => { tState = next; tSubs.forEach((f) => f()); };
let loading: Promise<void> | null = null;

function patchOne(t: Thread) {
  const rest = (tState.threads ?? []).filter((x) => x.id !== t.id);
  tEmit({ ...tState, threads: [t, ...rest] });
}

export const threads = {
  refresh(): Promise<void> {
    if (loading) return loading;
    loading = listThreads()
      .then((rows) => tEmit({ threads: rows, failed: false }))
      .catch(() => tEmit({ ...tState, failed: true }))
      .finally(() => { loading = null; });
    return loading;
  },
  upsert: patchOne,
  async create() { const t = await createThread(); patchOne(t); return t; },
  async rename(id: string, title: string) {
    const t = await renameThread(id, title);
    tEmit({ ...tState, threads: (tState.threads ?? []).map((x) => (x.id === id ? t : x)) });
    return t;
  },
  async favourite(id: string, fav: boolean) {
    const t = await setThreadFavourite(id, fav);
    tEmit({ ...tState, threads: (tState.threads ?? []).map((x) => (x.id === id ? t : x)) });
    return t;
  },
  async remove(id: string) {
    const { data: { session } } = await supabaseAuth.getSession();
    await deleteThread(id, String(session?.user.id ?? ""));
    tEmit({ ...tState, threads: (tState.threads ?? []).filter((x) => x.id !== id) });
  },
  find(id: string | null | undefined) { return id ? (tState.threads ?? []).find((x) => x.id === id) ?? null : null; },
};

/** Live chat list; loads once on first use. */
export function useThreads(): ThreadsState {
  const s = useSyncExternalStore((f) => { tSubs.add(f); return () => tSubs.delete(f); }, () => tState, () => tState);
  useEffect(() => { if (tState.threads === null && !tState.failed) threads.refresh(); }, []);
  return s;
}

// ─── Monthly allowance (never the number, only reached yes/no) ──────────────
export type AiLimit = { reached: boolean; trialEnded: boolean; resetLabel: string };
let lState: AiLimit = { reached: false, trialEnded: false, resetLabel: nextReset().label };
let lLoaded = false;
const lSubs = new Set<() => void>();
const lEmit = (n: AiLimit) => { lState = n; lSubs.forEach((f) => f()); };

export function refreshLimit() {
  lLoaded = true;
  getUsage().then((u) => {
    if (!u) return;
    const f = u.features?.advisor_messages as { used: number; limit: number | null; reached?: boolean } | undefined;
    const reached = !!f?.reached;
    lEmit({ reached, trialEnded: reached && u.plan === "free", resetLabel: nextReset().label });
  });
}

/** Called when a send comes back 402 (usage_limit). */
export function markLimitReached(trialEnded: boolean) {
  lEmit({ reached: true, trialEnded, resetLabel: nextReset().label });
}

export function useAiLimit(): AiLimit {
  const s = useSyncExternalStore((f) => { lSubs.add(f); return () => lSubs.delete(f); }, () => lState, () => lState);
  useEffect(() => { if (!lLoaded) refreshLimit(); }, []);
  return s;
}

// ─── Toasts (bottom centre, Figma 378:3649) ─────────────────────────────────
export type AiToast = { id: number; text: string; tone: "success" | "error" };
let toastState: AiToast[] = [];
const toastSubs = new Set<() => void>();
const toastEmit = (n: AiToast[]) => { toastState = n; toastSubs.forEach((f) => f()); };

export function aiToast(text: string, tone: "success" | "error" = "success") {
  const id = Date.now() + Math.random();
  toastEmit([...toastState.slice(-2), { id, text, tone }]);
  setTimeout(() => dismissAiToast(id), 4000);
}

export function dismissAiToast(id: AiToast["id"]) { toastEmit(toastState.filter((t) => t.id !== id)); }
export function useAiToasts(): AiToast[] {
  return useSyncExternalStore((f) => { toastSubs.add(f); return () => toastSubs.delete(f); }, () => toastState, () => toastState);
}

// ─── Small hooks ─────────────────────────────────────────────────────────────
export function useMedia(query: string): boolean {
  const get = () => typeof window !== "undefined" && window.matchMedia(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    const m = window.matchMedia(query);
    const fn = () => setOn(m.matches);
    fn();
    m.addEventListener("change", fn);
    return () => m.removeEventListener("change", fn);
  }, [query]);
  return on;
}

export const usePhone = () => useMedia("(max-width: 767.98px)");

/** Download a chat as plain text (Chat ⋯ → Download chat). */
export function downloadChat(title: string, messages: { role: string; content: string }[]) {
  const body = messages.map((m) => `${m.role === "user" ? "You" : "HelloMaal AI"}:\n${m.content}`).join("\n\n");
  const text = `${title}\n\n${body}\n\n---\nHelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `hellomaal-chat-${(title || "chat").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat"}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export type { Thread };
