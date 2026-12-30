// Advisor — chats are stored server-side (routes/advisor-threads.js); the reply
// comes from /api/v1/advisor/stream, with /message as a compatibility fallback,
// after which the turn is persisted to the chat.
import type { WidgetSpec } from "@/lib/widgets.functions";
import { isChatLimit, usageLimitError } from "@/lib/usage-limit.mjs";
import { advisorDraftKey, handleUnauthenticated } from "@/integrations/api";

export type Thread = { id: string; title: string; is_favourite: boolean; created_at?: string; updated_at: string };
export type Citation = { label: string; url?: string };
export type FeedbackRating = "up" | "down" | null;
export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at?: string;
  widgets?: WidgetSpec[];
  followUps?: string[];
  citations?: Citation[];
  rating?: FeedbackRating;
  /** Insight card a sparkle chat started with (on the question). */
  context?: { label: string; value?: string; note?: string };
};

export const DEFAULT_THREAD_TITLE = "New chat";
const BASE = "/api/v1/advisor/threads";

// Callers pass the Lovable-style { data: { ... } } envelope — unwrap it, but
// also tolerate a flat object.
function unwrapArg<T>(payload: unknown): T {
  const p = payload as { data?: T } | undefined;
  return ((p && p.data !== undefined ? p.data : p) ?? {}) as T;
}

async function api<T>(path: string, init: RequestInit = {}, fallback = "Something went wrong. Please try again."): Promise<T> {
  const r = await fetch(BASE + path, {
    credentials: "include",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers || {}) },
  });
  if (r.status === 401) handleUnauthenticated();
  const json = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(json?.error || fallback), { status: r.status });
  return json as T;
}

// ─── Chats kept in localStorage before server storage (June 2026) ──────────
// These keys were never scoped to an account, so the browser cannot tell whose
// chats they are: importing them could hand one person's old chats to whoever
// signs in next on a shared browser. They are deleted instead, never imported.
const LEGACY_THREADS_KEY = "maal_advisor_threads";
const LEGACY_OWNER_KEY = "maal_advisor_legacy_owner";
let legacyCleared = false;

function clearLegacyThreads(): void {
  if (legacyCleared) return;
  legacyCleared = true;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key === LEGACY_THREADS_KEY || key === LEGACY_OWNER_KEY || key.startsWith("maal_msgs_")) localStorage.removeItem(key);
    }
  } catch { /* storage unavailable */ }
}

// ─── Threads ────────────────────────────────────────────────────────────────
export async function listThreads(): Promise<Thread[]> {
  clearLegacyThreads();
  const j = await api<{ threads: Thread[] }>("", {}, "Couldn't load your chats.");
  return j.threads ?? [];
}

export async function createThread(): Promise<Thread> {
  const j = await api<{ thread: Thread }>("", { method: "POST", body: "{}" }, "Couldn't start a new chat.");
  return j.thread;
}

export async function renameThread(id: string, title: string): Promise<Thread> {
  const j = await api<{ thread: Thread }>(`/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) }, "Couldn't rename that chat.");
  return j.thread;
}

export async function setThreadFavourite(id: string, isFavourite: boolean): Promise<Thread> {
  const j = await api<{ thread: Thread }>(`/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ is_favourite: isFavourite }) }, "Couldn't update favourites.");
  return j.thread;
}

export async function deleteThread(id: string, accountId: string): Promise<void> {
  await api(`/${encodeURIComponent(id)}`, { method: "DELETE" }, "Couldn't delete that chat.");
  try { localStorage.removeItem(advisorDraftKey(accountId, id)); } catch { /* storage unavailable */ }
}

export async function getThreadMessages(data?: unknown): Promise<Message[]> {
  const { threadId } = unwrapArg<{ threadId?: string }>(data);
  if (!threadId) return [];
  const j = await api<{ thread: Thread; messages: Message[] }>(`/${encodeURIComponent(threadId)}`, { cache: "no-store" }, "Couldn't load this chat.");
  return j.messages ?? [];
}

export async function saveMessageFeedback(threadId: string, messageId: string, rating: FeedbackRating): Promise<FeedbackRating> {
  const path = `/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/feedback`;
  const j = await api<{ rating: FeedbackRating }>(path, { method: "POST", body: JSON.stringify({ rating }) }, "Couldn't save feedback.");
  return j.rating;
}

// ─── Send ───────────────────────────────────────────────────────────────────
export type AdvisorReply = {
  reply: string;
  widgets?: WidgetSpec[];
  followUps?: string[];
  citations?: Citation[];
  aborted?: boolean;
  /** This month's allowance is used up (402 usage_limit): only the question was saved. */
  limited?: boolean;
  /** The 14-day trial ended without a plan (402 with trialEnded). */
  trialEnded?: boolean;
  /** The answer could not be produced; the question is saved and the member can try again. */
  failed?: boolean;
  thread?: Thread;
  messageId?: string;
};

export const ADVISOR_STAGES = ["retrieving_data", "checking_constants", "consulting", "drafting", "verifying", "revising"] as const;
export type AdvisorStage = (typeof ADVISOR_STAGES)[number];
type AdvisorProgress = { stage: AdvisorStage; phase: "start" | "end"; /** What was read, in words from the server. */ detail?: string };
/** The answer's draft while it is written and checked: add text, or clear it. */
export type AdvisorDraft = { type: "delta"; text: string } | { type: "reset" };
type AdvisorAnswer = Pick<AdvisorReply, "reply" | "widgets" | "followUps" | "citations">;

async function readAdvisorStream(
  response: Response,
  onProgress?: (progress: AdvisorProgress) => void,
  onDraft?: (draft: AdvisorDraft) => void,
): Promise<AdvisorAnswer> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Advisor stream unavailable");
  const decoder = new TextDecoder();
  let buffer = "";
  let answer: AdvisorAnswer | undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Advisor stream ended before the answer was complete");
      buffer += decoder.decode(value, { stream: true });
      let separator: RegExpExecArray | null;
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const lines = buffer.slice(0, separator.index).split(/\r?\n/);
        buffer = buffer.slice(separator.index + separator[0].length);
        const event = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
        if (event === "error") throw new Error("Advisor stream failed");
        if (event === "done" && answer) return answer;
        if (event !== "step" && event !== "final" && event !== "draft") continue;
        const payload = JSON.parse(lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n"));
        if (event === "final" && typeof payload?.reply === "string") answer = payload;
        if (event === "draft" && payload?.type === "reset") onDraft?.({ type: "reset" });
        if (event === "draft" && payload?.type === "delta" && typeof payload.text === "string") onDraft?.({ type: "delta", text: payload.text });
        if (event === "step" && ADVISOR_STAGES.includes(payload?.stage) && (payload.phase === "start" || payload.phase === "end")) {
          onProgress?.({ stage: payload.stage, phase: payload.phase, ...(typeof payload.detail === "string" && payload.detail ? { detail: payload.detail } : {}) });
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/**
 * Ask HelloMaal AI and save the turn to the chat. The question is saved as it
 * is sent, so leaving before the answer never loses it; the answer follows.
 * `context` is the insight card a sparkle question was asked from; it is saved
 * on the question so the chat shows it again later. `card` is the one the chat
 * started from, sent with every question so follow-ups keep its figures.
 */
export async function sendAdvisorMessage(
  data?: unknown,
  opts?: {
    signal?: AbortSignal;
    history?: { role: string; content: string }[];
    context?: Message["context"] | null;
    card?: Message["context"] | null;
    /** The question is already in the chat (Try again), so only save the answer. */
    questionSaved?: boolean;
    onQuestionSaved?: (thread: Thread, id?: string) => void;
    onProgress?: (progress: AdvisorProgress) => void;
    onDraft?: (draft: AdvisorDraft) => void;
  },
): Promise<AdvisorReply> {
  const { threadId, content } = unwrapArg<{ threadId?: string; content?: string }>(data);
  if (!threadId || !content) return { reply: "", failed: true };

  let history = opts?.history;
  if (!history) {
    try { history = (await getThreadMessages({ threadId })).map((m) => ({ role: m.role, content: m.content })); }
    catch { history = []; }
  }

  const question: { role: "user"; content: string; meta?: unknown } = { role: "user", content };
  if (opts?.context?.label) question.meta = { context: opts.context };
  const questionSaved: Promise<boolean> = opts?.questionSaved ? Promise.resolve(true)
    : persistTurn(threadId, [question], { keepalive: true, signal: AbortSignal.timeout(15_000) })
      .then((r) => { opts?.onQuestionSaved?.(r.thread, r.messageIds?.[0]); return true; })
      .catch(() => false);

  try {
    const request: RequestInit = {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: content, history: history.slice(-10), threadId, context: opts?.card ?? opts?.context ?? undefined }),
      signal: opts?.signal,
    };
    let response = await fetch("/api/v1/advisor/stream", request);
    const legacy = [404, 405, 501].includes(response.status);
    if (legacy) {
      await response.body?.cancel().catch(() => undefined);
      response = await fetch("/api/v1/advisor/message", request);
    }
    if (response.status === 401) handleUnauthenticated();

    let answer: AdvisorAnswer;
    if (response.ok && response.headers.get("Content-Type")?.startsWith("text/event-stream")) {
      answer = await readAdvisorStream(response, opts?.onProgress, opts?.onDraft);
    } else {
      const json = await response.json().catch(() => null);
      if (isChatLimit(response.status, json)) {
        return { reply: String(json.error || ""), limited: true, trialEnded: !!json.trialEnded };
      }
      // Another limit, such as watches: show why in the chat, which stays open.
      const otherLimit = usageLimitError(response.status, json);
      if (otherLimit) answer = { reply: otherLimit.message };
      else if (response.ok && (legacy || json?.live === false) && typeof json?.reply === "string") answer = json;
      else return { reply: "", failed: true };
    }

    opts?.signal?.throwIfAborted();
    const { reply, widgets, followUps, citations } = answer;
    const answerMessage = { role: "assistant" as const, content: reply, meta: { widgets, followUps, citations } };
    const saved = await persistTurn(threadId, (await questionSaved) ? [answerMessage] : [question, answerMessage]).catch(() => undefined);
    return { reply, widgets, followUps, citations, thread: saved?.thread, messageId: saved?.messageIds?.at(-1) };
  } catch (error) {
    if (opts?.signal?.aborted || (error instanceof Error && error.name === "AbortError")) return { reply: "", aborted: true };
    return { reply: "", failed: true };
  } finally {
    // However it ended, know whether the question was saved before it can be
    // asked again, or it would be saved twice.
    await questionSaved;
  }
}

async function persistTurn(threadId: string, messages: { role: "user" | "assistant"; content: string; meta?: unknown }[], init: RequestInit = {}) {
  return api<{ thread: Thread; messageIds?: string[] }>(`/${encodeURIComponent(threadId)}/messages`, { ...init, method: "POST", body: JSON.stringify({ messages }) });
}
