// Questions HelloMaal AI is answering right now, kept outside the chat view so
// that closing the drawer, opening the full page or asking something else
// doesn't stop an answer. The chat view (Conversation.tsx) attaches to the turn
// of its chat; with no view attached, the answer is still saved to the chat.
import { useSyncExternalStore } from "react";
import { ADVISOR_STAGES, sendAdvisorMessage, type AdvisorReply, type AdvisorStage } from "@/lib/advisor.functions";
import { supabaseAuth } from "@/integrations/api";
import { markLimitReached, threads, type AiContext } from "./api";

export type Progress = Partial<Record<AdvisorStage, "active" | "done">>;

export type Details = Partial<Record<AdvisorStage, string>>;

export type Turn = {
  threadId: string;
  question: string;
  context: AiContext | null;
  /** The saved question's id, once the server has it. */
  questionId?: string;
  progress: Progress;
  /** What a step read, when the server says ("Read 214 transactions and 2 goals."). */
  details: Details;
  /** The answer as it is written, before the fact-check finishes (HEL-309). */
  draft: string;
};

export type TurnResult = AdvisorReply & { stages: AdvisorStage[]; details: Details; seconds: number };

type Live = { turn: Turn; controller: AbortController; onDone: Set<(turn: Turn, result: TurnResult) => void> };

const live = new Map<string, Live>();
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function patch(entry: Live, next: Partial<Turn>) {
  if (live.get(entry.turn.threadId) !== entry) return;
  entry.turn = { ...entry.turn, ...next };
  emit();
}

let watchingAccount = false;
let account: string | null = null;
/** An answer belongs to the account that asked: stop them all when it changes. */
function watchAccount() {
  void supabaseAuth.getSession().then(({ data: { session } }) => { account = session ? String(session.user.id) : null; });
  if (watchingAccount) return;
  watchingAccount = true;
  supabaseAuth.onAuthStateChange((_event, session) => {
    const next = session ? String(session.user.id) : null;
    if (next && next === account) return;
    account = next;
    for (const entry of [...live.values()]) { entry.onDone.clear(); entry.controller.abort(); }
  });
}

export function startTurn({ threadId, question, context = null, card = context, history = [], questionId }: {
  threadId: string;
  question: string;
  /** The card this question was asked from; saved with the question. */
  context?: AiContext | null;
  /** The card the chat started from, sent with every question in it. */
  card?: AiContext | null;
  history?: { role: string; content: string }[];
  /** Set when the question is already saved (Try again). */
  questionId?: string;
}): Turn {
  const running = live.get(threadId);
  if (running) return running.turn;
  watchAccount();
  const entry: Live = {
    turn: { threadId, question, context, questionId, progress: {}, details: {}, draft: "" },
    controller: new AbortController(),
    onDone: new Set(),
  };
  live.set(threadId, entry);
  emit();
  const started = performance.now();
  void sendAdvisorMessage({ threadId, content: question }, {
    signal: entry.controller.signal, history, context, card, questionSaved: !!questionId,
    onQuestionSaved: (thread, id) => { threads.upsert(thread); patch(entry, { questionId: id }); },
    onProgress: ({ stage, phase, detail }) => {
      if (!entry.controller.signal.aborted) patch(entry, { progress: { ...entry.turn.progress, [stage]: phase === "start" ? "active" : "done" }, ...(detail ? { details: { ...entry.turn.details, [stage]: detail } } : {}) });
    },
    onDraft: (d) => {
      if (!entry.controller.signal.aborted) patch(entry, { draft: d.type === "reset" ? "" : entry.turn.draft + d.text });
    },
  }).then((res) => {
    if (res.limited) markLimitReached(!!res.trialEnded);
    if (res.thread && !entry.controller.signal.aborted) threads.upsert(res.thread);
    const result: TurnResult = {
      ...res,
      stages: ADVISOR_STAGES.filter((s) => entry.turn.progress[s] === "done"),
      details: entry.turn.details,
      seconds: Math.max(1, Math.round((performance.now() - started) / 1000)),
    };
    // The view adds the answer in the same update that ends the turn.
    entry.onDone.forEach((f) => f(entry.turn, result));
    live.delete(threadId);
    emit();
  });
  return entry.turn;
}

export const getTurn = (threadId: string): Turn | null => live.get(threadId)?.turn ?? null;

/** Stop the answer being written in this chat, if any. */
export function stopTurn(threadId: string) { live.get(threadId)?.controller.abort(); }

/** Be told when this chat's answer ends. Returns the unsubscribe. */
export function onTurnDone(threadId: string, fn: (turn: Turn, result: TurnResult) => void): () => void {
  const entry = live.get(threadId);
  entry?.onDone.add(fn);
  return () => { entry?.onDone.delete(fn); };
}

export function useTurn(threadId: string | null): Turn | null {
  const get = () => (threadId ? getTurn(threadId) : null);
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, get, get);
}

/** Create a chat and ask its first question. Returns the chat's id. */
export async function startChat(question: string, context?: AiContext | null): Promise<string> {
  const t = await threads.create();
  startTurn({ threadId: t.id, question, context });
  return t.id;
}
