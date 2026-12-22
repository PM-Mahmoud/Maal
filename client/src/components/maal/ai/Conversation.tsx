import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { Link } from "@tanstack/react-router";
import { advisorDraftKey, supabaseAuth } from "@/integrations/api";
import {
  AlertCircle, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronUp, CircleCheck, Copy, Hourglass,
  LayoutDashboard, LoaderCircle, Lock, Mic, RefreshCw, Sparkles, Square, ThumbsDown, ThumbsUp,
} from "lucide-react";
import {
  ADVISOR_STAGES, getThreadMessages, saveMessageFeedback, sendAdvisorMessage,
  type AdvisorStage, type Citation, type FeedbackRating, type Thread,
} from "@/lib/advisor.functions";
import { addWidget, type WidgetSpec } from "@/lib/widgets.functions";
import { fetchProfile } from "@/lib/profile";
import { MaalMark } from "@/components/maal/MaalMark";
import { financialYearLabel } from "../../../../../shared/ai-chats.mjs";
import {
  aiToast, markLimitReached, startChat, takeAutosend, threads, useAiLimit, type AiContext,
} from "./api";
import { Thinking } from "@/components/maal/motion/Marks";
import { AnswerText, Money } from "./Markdown";
import { AiWidget } from "./Widget";

type Msg = {
  id?: string;
  role: "user" | "assistant";
  content: string;
  widgets?: WidgetSpec[];
  followUps?: string[];
  citations?: Citation[];
  rating?: FeedbackRating;
  context?: AiContext;
  stopped?: boolean;
  /** What the advisor did for this answer, shown under it (this session only). */
  work?: Work;
};

type Work = { stages: AdvisorStage[]; seconds: number; calculations: string[] };

/** Try asking (Figma 370:4440). Australian, profit-based starters. */
export const TRY_ASKING = [
  "How is my net worth tracking?",
  "Should I salary sacrifice into super?",
  "How does First Home Super Saver work?",
];

type Progress = Partial<Record<AdvisorStage, "active" | "done">>;

function stepCopy(stage: AdvisorStage, done: boolean) {
  const fy = financialYearLabel();
  const c: Record<AdvisorStage, [string, string, string]> = {
    retrieving_data: ["Reviewing your financial snapshot", "Looking at your accounts, investments, super and goals.", "Looked at your accounts, investments, super and goals."],
    checking_constants: ["Applying Australian rules", `Using the ${fy} tax and super figures.`, `Used the ${fy} tax and super figures.`],
    drafting: ["Drafting your answer", "Putting your answer together.", "Put your answer together."],
    verifying: ["Checking the numbers", "Checking every figure against your data.", "Checked every figure against your data."],
    revising: ["Tidying up the answer", "Fixing anything the check found.", "Fixed what the check found."],
  };
  return { title: c[stage][0], desc: done ? c[stage][2] : c[stage][1] };
}

/** "Working on your answer" step box (Figma 370:4471); insight chats say "Generating insight", closed. */
function Working({ progress, insight }: { progress: Progress; insight: boolean }) {
  const [open, setOpen] = useState(!insight);
  const steps = ADVISOR_STAGES.filter((s) => progress[s]);
  return (
    <div className="ai-working" aria-live="polite">
      <button type="button" className="ai-working-head" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!steps.length}>
        <Thinking />
        <span>{insight ? "Generating insight" : "Working on your answer"}</span>
        {steps.length > 0 && (open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />)}
      </button>
      {open && steps.length > 0 && (
        <ol className="ai-steps">
          {steps.map((s) => {
            const done = progress[s] === "done";
            const { title, desc } = stepCopy(s, done);
            return (
              <li key={s} data-done={done}>
                {done ? <CircleCheck aria-hidden /> : <LoaderCircle className="ai-spin" aria-hidden />}
                <span className="ai-step-title">{title}</span>
                <span className="ai-step-desc">{desc}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * The honest work panel under a finished answer: how long it took and, when
 * opened, the steps that actually ran and any calculation the server worked
 * out. Built only from step events and figure cards, never from model text.
 */
function WorkSummary({ work }: { work: Work }) {
  const [open, setOpen] = useState(false);
  const count = work.stages.length + work.calculations.length;
  return (
    <div className="ai-work-done">
      <button type="button" className="ai-work-done-head" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!count}>
        <CircleCheck aria-hidden />
        <span>Answered in {work.seconds}s</span>
        {count > 0 && <span className="ai-work-done-count">· {count} {count === 1 ? "step" : "steps"}</span>}
        {count > 0 && (open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />)}
      </button>
      {open && count > 0 && (
        <ol className="ai-steps">
          {work.stages.map((s) => {
            const { title, desc } = stepCopy(s, true);
            return (
              <li key={s} data-done>
                <CircleCheck aria-hidden />
                <span className="ai-step-title">{title}</span>
                <span className="ai-step-desc">{desc}</span>
              </li>
            );
          })}
          {work.calculations.map((c, i) => (
            <li key={`c${i}`} data-done>
              <CircleCheck aria-hidden />
              <span className="ai-step-title">Worked out the figures</span>
              <span className="ai-step-desc">{c}, calculated by HelloMaal from reviewed rates.</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The answer as it is written (HEL-309), shown while the fact-check runs. The
 * checked answer replaces it; a failed check removes it.
 */
function DraftAnswer({ text }: { text: string }) {
  return (
    <div className="ai-answer ai-draft" aria-busy="true">
      <p className="ai-draft-status" role="status">
        <LoaderCircle className="ai-spin" aria-hidden />
        <span>Checking figures</span>
      </p>
      <AnswerText text={text} />
    </div>
  );
}

/** Insight card at the top of a sparkle chat (Figma 379:5866). */
export function ContextCard({ context }: { context: AiContext }) {
  return (
    <div className="ai-context">
      <div>
        <p className="ai-kicker">{context.label}</p>
        <p className="ai-context-line">
          {context.value && <span className="ai-context-value"><Money k="cv" text={context.value} /></span>}
          {context.note && <span className="ai-context-note"><Money k="cn" text={context.note} /></span>}
        </p>
      </div>
      <Sparkles aria-hidden className="ai-context-icon" />
    </div>
  );
}

function AddToDashboard({ widget }: { widget: WidgetSpec }) {
  const [state, setState] = useState<"idle" | "busy" | "added">("idle");
  return (
    <button
      type="button"
      className="ai-btn ai-btn--sm"
      disabled={state !== "idle"}
      onClick={async () => {
        setState("busy");
        try {
          if (await addWidget(widget.source, widget.title)) { setState("added"); aiToast("Added to your dashboard."); }
          else { setState("idle"); aiToast("Couldn’t add that to your dashboard. Try again.", "error"); }
        } catch { setState("idle"); aiToast("Couldn’t add that to your dashboard. Try again.", "error"); }
      }}
    >
      {state === "added" ? <Check aria-hidden /> : <LayoutDashboard aria-hidden />}
      {state === "added" ? "Added" : "Add to Dashboard"}
    </button>
  );
}

/** 👍 👎 copy (Figma 370:4502), with the thank-you line once rated (379:6482). */
function FeedbackRow({ threadId, msg }: { threadId: string; msg: Msg }) {
  const [vote, setVote] = useState<FeedbackRating>(msg.rating ?? null);
  const [thanked, setThanked] = useState(false);
  const [saving, setSaving] = useState(false);
  async function rate(next: "up" | "down") {
    if (saving || !msg.id) return;
    setSaving(true);
    const prev = vote;
    const target = vote === next ? null : next;
    setVote(target);
    try {
      setVote(await saveMessageFeedback(threadId, msg.id, target));
      setThanked(target !== null);
    } catch {
      setVote(prev);
      aiToast("Couldn’t save your feedback. Try again.", "error");
    } finally { setSaving(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(msg.content); aiToast("Copied to clipboard."); }
    catch { aiToast("Couldn’t copy. Select the text and copy it instead.", "error"); }
  }
  return (
    <div className="ai-feedback">
      {msg.id && (
        <>
          <button type="button" className="ai-icon-btn ai-icon-btn--sm" aria-label="Helpful" title="Helpful" aria-pressed={vote === "up"} onClick={() => rate("up")}><ThumbsUp aria-hidden /></button>
          <button type="button" className="ai-icon-btn ai-icon-btn--sm" data-tone="down" aria-label="Not helpful" title="Not helpful" aria-pressed={vote === "down"} onClick={() => rate("down")}><ThumbsDown aria-hidden /></button>
        </>
      )}
      <button type="button" className="ai-icon-btn ai-icon-btn--sm" aria-label="Copy answer" title="Copy" onClick={copy}><Copy aria-hidden /></button>
      {thanked && <span className="ai-thanks" role="status">Thanks, this helps us improve.</span>}
    </div>
  );
}

/** An official Australian government page (https, *.gov.au) or null. */
function officialLink(url?: string): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === "https:" && (host === "gov.au" || host.endsWith(".gov.au")) ? u.toString() : null;
  } catch { return null; }
}

function Answer({ threadId, msg, last, busy, onAsk }: { threadId: string; msg: Msg; last: boolean; busy: boolean; onAsk: (q: string) => void }) {
  if (msg.stopped) return <p className="ai-stopped">Stopped. Ask again whenever you’re ready.</p>;
  // Figure cards lead the answer (the text quotes them); charts follow it.
  const cards = msg.widgets?.filter((w) => w.type === "figures") ?? [];
  const charts = msg.widgets?.filter((w) => w.type !== "figures") ?? [];
  return (
    <div className="ai-answer">
      {msg.work && <WorkSummary work={msg.work} />}
      {cards.map((w, i) => <AiWidget key={`f${i}`} widget={w} />)}
      <AnswerText text={msg.content} />
      {charts.map((w, i) => (
        <AiWidget key={i} widget={w} action={w.canSave !== false ? <AddToDashboard widget={w} /> : undefined} />
      ))}
      {msg.citations && msg.citations.length > 0 && (
        <div className="ai-based">
          <span>Based on</span>
          {msg.citations.map((c, i) => officialLink(c.url)
            ? <a key={i} className="ai-source ai-source--link" href={officialLink(c.url)!} target="_blank" rel="noopener noreferrer">{c.label}<ArrowUpRight aria-hidden /></a>
            : <span key={i} className="ai-source">{c.label}</span>)}
        </div>
      )}
      <FeedbackRow threadId={threadId} msg={msg} />
      {last && msg.followUps && msg.followUps.length > 0 && (
        <div className="ai-followups">
          {msg.followUps.map((q, i) => (
            <button key={i} type="button" className="ai-followup" onClick={() => onAsk(q)} disabled={busy}>
              <ArrowUpRight aria-hidden />{q}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Monthly limit card (Figma 378:4324): never states the number. */
export function LimitCard() {
  const limit = useAiLimit();
  return (
    <div className="ai-limit" role="status">
      <p className="ai-limit-title">
        {limit.trialEnded ? <Lock aria-hidden /> : <Hourglass aria-hidden />}
        {limit.trialEnded ? "Join HelloMaal to keep using HelloMaal AI" : "You’ve reached this month’s HelloMaal AI limit"}
      </p>
      <p>
        {limit.trialEnded
          ? "Your free trial has ended. Your chats are saved and will be here when you join."
          : `It resets on ${limit.resetLabel}. Everything else in HelloMaal keeps working as usual.`}
      </p>
      {limit.trialEnded
        ? <a href="/subscribe" className="ai-btn ai-btn--primary ai-btn--sm">Join HelloMaal</a>
        : <Link to="/app/settings/membership" className="ai-btn ai-btn--sm">See your membership</Link>}
    </div>
  );
}

function ErrorCard({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div className="ai-error" role="alert">
      <p className="ai-error-title"><AlertCircle aria-hidden />Something went wrong</p>
      <p>{text}</p>
      <button type="button" className="ai-btn ai-btn--sm" onClick={onRetry}><RefreshCw aria-hidden />Try again</button>
    </div>
  );
}

/** Composer (Figma 370:4440): textarea, mic, send / stop, and the line under it. */
export function Composer({
  value, onChange, onSubmit, busy, onStop, placeholder, inputRef, autoFocus,
}: {
  value: string; onChange: (v: string) => void; onSubmit: () => void; busy: boolean; onStop?: () => void;
  placeholder: string; inputRef?: MutableRefObject<HTMLTextAreaElement | null>; autoFocus?: boolean;
}) {
  const limit = useAiLimit();
  const local = useRef<HTMLTextAreaElement | null>(null);
  const ref = inputRef ?? local;
  const recog = useRef<{ stop: () => void } | null>(null);
  const [listening, setListening] = useState(false);
  const voice = typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
  const locked = limit.reached;
  useEffect(() => () => recog.current?.stop(), []);

  function toggleVoice() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    if (listening) { recog.current?.stop(); return; }
    const rec = new SR();
    rec.lang = "en-AU"; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (ev: any) => {
      const text = ev.results?.[0]?.[0]?.transcript ?? "";
      if (text) onChange((value ? value + " " : "") + text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => { setListening(false); aiToast("Voice input stopped. Check your microphone permission.", "error"); };
    recog.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="ai-composer-wrap">
      <form className="ai-composer" data-locked={locked} onSubmit={(e) => { e.preventDefault(); if (!locked) onSubmit(); }}>
        <textarea
          ref={ref}
          rows={3}
          dir="auto"
          value={locked ? "" : value}
          autoFocus={autoFocus}
          disabled={locked}
          maxLength={2000}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!locked) onSubmit(); }
          }}
          placeholder={locked ? (limit.trialEnded ? "Join HelloMaal to keep asking" : `Available again on ${limit.resetLabel}`) : placeholder}
          aria-label="Ask HelloMaal AI a question about your money"
        />
        <div className="ai-composer-actions">
          {voice && (
            <button type="button" className="ai-icon-btn ai-icon-btn--sm" data-on={listening} onClick={toggleVoice} disabled={locked}
              aria-label={listening ? "Stop voice input" : "Voice input"} title="Voice input" aria-pressed={listening}>
              <Mic aria-hidden />
            </button>
          )}
          {busy && onStop ? (
            <button type="button" className="ai-send" onClick={onStop} aria-label="Stop answering" title="Stop"><Square aria-hidden /></button>
          ) : (
            <button type="submit" className="ai-send" disabled={locked || !value.trim() || busy} aria-label="Send" title="Send"><ArrowUp aria-hidden /></button>
          )}
        </div>
      </form>
      <p className="ai-composer-note">General information only, not financial advice. <a href="/ai-transparency">See how our AI works.</a></p>
    </div>
  );
}

/** Welcome + Try asking (Figma 370:4440), shown before the first question. */
export function Welcome({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  const [name, setName] = useState("");
  useEffect(() => {
    fetchProfile().then((p) => {
      const first = (p?.display_name || "").trim().split(/[\s._-]+/)[0] || "";
      setName(first ? first.charAt(0).toUpperCase() + first.slice(1) : "");
    });
  }, []);
  return (
    <div className="ai-welcome">
      <div className="ai-welcome-hero">
        <MaalMark size={36} />
        <h2 className="ai-welcome-title">{name ? `Welcome back, ${name}!` : "Welcome back!"}</h2>
        <p>Ask about your spending, super, goals or anything in your HelloMaal account.</p>
      </div>
      <div className="ai-try">
        <p className="ai-kicker">Try asking</p>
        {TRY_ASKING.map((q) => (
          <button key={q} type="button" className="ai-try-chip" onClick={() => onPick(q)} disabled={disabled}>
            <Sparkles aria-hidden />{q}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A chat: the welcome before the first question (threadId null), then the
 * questions, working steps, answers, limit and error cards, and the
 * composer. Keyed by threadId. The first question of a new chat creates the
 * chat and hands over to `onOpen(id)`.
 */
export function Conversation({
  threadId, onOpen, onThreadSaved, autoFocus, initial,
}: {
  threadId: string | null;
  /** New chat only: ask this straight away (Ask bar, ⌘/, card sparkles). */
  initial?: { question: string; context?: AiContext | null } | null;
  onOpen: (id: string) => void;
  onThreadSaved?: (t?: Thread) => void;
  autoFocus?: boolean;
}) {
  const limit = useAiLimit();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [loaded, setLoaded] = useState(threadId === null);
  // Drafts are keyed by account, and the composer opens only once the server has
  // confirmed this account can read the chat, so a stale or foreign draft is
  // never shown or sent.
  const canCompose = useRef(threadId === null);
  const draftKeyRef = useRef<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(threadId === null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress>({});
  const progressRef = useRef<Progress>({});
  progressRef.current = progress;
  const [draft, setDraft] = useState("");
  const [failure, setFailure] = useState<{ text: string; retry: () => void } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [insight, setInsight] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = messages;
  const genRef = useRef(0);

  const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const toEnd = (smooth = true) => requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: "end", behavior: smooth && !reduce ? "smooth" : "auto" }));
  // A new answer opens at its question (Figma 370:4502), not at its last line.
  const toLastQuestion = () => requestAnimationFrame(() => {
    const qs = endRef.current?.parentElement?.querySelectorAll<HTMLElement>("[data-q]");
    const q = qs && qs[qs.length - 1];
    if (q) q.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    else toEnd();
  });

  useEffect(() => {
    const gen = ++genRef.current;
    setMessages([]); setFailure(null); setLoadError(null); setProgress({}); setDraft("");
    draftKeyRef.current = null;
    if (!threadId) { canCompose.current = true; setComposerOpen(true); setLoaded(true); setInput(""); return; }
    canCompose.current = false; setComposerOpen(false);
    setLoaded(false); setInput("");
    const { data: { subscription } } = supabaseAuth.onAuthStateChange((_event, session) => {
      if (genRef.current !== gen) return;
      if (session && draftKeyRef.current === advisorDraftKey(String(session.user.id), threadId)) return;
      // Signed out, or a different account signed in: drop everything in flight.
      genRef.current++; canCompose.current = false; draftKeyRef.current = null;
      abortRef.current?.abort(); abortRef.current = null;
      setMessages([]); setInput(""); setBusy(false); setComposerOpen(false); setLoaded(false);
    });
    Promise.all([supabaseAuth.getSession(), getThreadMessages({ threadId })]).then(([{ data: { session } }, rows]) => {
      if (genRef.current !== gen) return;
      if (!session) throw Object.assign(new Error("Not signed in"), { status: 401 });
      const key = advisorDraftKey(String(session.user.id), threadId);
      draftKeyRef.current = key;
      setMessages(rows as Msg[]);
      setInsight(!!(rows[0] as Msg | undefined)?.context);
      try { setInput(localStorage.getItem(key) || ""); } catch { /* storage unavailable */ }
      canCompose.current = true; setComposerOpen(true);
      setLoaded(true);
      const pending = rows.length === 0 ? takeAutosend(threadId) : null;
      if (pending) { submit(pending.question, pending.context); return; }
      toEnd(false);
    }).catch((e: { status?: number }) => {
      if (genRef.current !== gen) return;
      setLoaded(true);
      setLoadError(e?.status === 404 ? "This chat no longer exists." : "Couldn’t load this chat. Check your connection and try again.");
    });
    return () => { subscription.unsubscribe(); genRef.current++; canCompose.current = false; abortRef.current?.abort(); abortRef.current = null; setBusy(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  function onInput(v: string) {
    if (!canCompose.current) return;
    setInput(v);
    const key = draftKeyRef.current;
    if (!threadId || !key) return;
    try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* ignore */ }
  }

  // New chat: create it, then the chat view sends the question.
  async function begin(text: string, context?: AiContext | null) {
    const q = text.trim();
    if (!q || busy || limit.reached) return;
    setBusy(true); setFailure(null);
    setMessages([{ role: "user", content: q, context: context ?? undefined }]);
    try {
      const t = await startChat(q, context ?? undefined);
      setInput("");
      onOpen(t.id);
    } catch {
      setBusy(false);
      setFailure({ text: "Couldn’t start your chat. Check your connection and try again.", retry: () => { setMessages([]); begin(q, context); } });
    }
  }

  // Ask bar / ⌘/ / sparkle: start the chat once, on mount.
  const startedRef = useRef(false);
  useEffect(() => {
    if (threadId || !initial?.question || startedRef.current) return;
    startedRef.current = true;
    begin(initial.question, initial.context);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(text: string, context?: AiContext | null) {
    const q = text.trim();
    if (!q || busy || !threadId || !canCompose.current) return;
    if (limit.reached) return;
    const gen = genRef.current;
    const history = msgsRef.current.filter((m) => !m.stopped).map((m) => ({ role: m.role, content: m.content }));
    setFailure(null); setInput("");
    try { if (draftKeyRef.current) localStorage.removeItem(draftKeyRef.current); } catch { /* ignore */ }
    if (context) setInsight(true);
    setMessages((m) => [...m, { role: "user", content: q, context: context ?? undefined }]);
    setProgress({});
    setDraft("");
    setBusy(true);
    const started = performance.now();
    const controller = new AbortController();
    abortRef.current = controller;
    toEnd();
    let draftStarted = false;
    const res = await sendAdvisorMessage({ threadId, content: q }, {
      signal: controller.signal, history, context,
      onProgress: ({ stage, phase }) => {
        if (genRef.current === gen && !controller.signal.aborted) setProgress((p) => ({ ...p, [stage]: phase === "start" ? "active" : "done" }));
      },
      onDraft: (d) => {
        if (genRef.current !== gen || controller.signal.aborted) return;
        // The first words of a draft: bring the question to the top, so the answer grows in view.
        if (d.type === "delta" && !draftStarted) { draftStarted = true; toLastQuestion(); }
        if (d.type === "reset") draftStarted = false;
        setDraft((t) => (d.type === "reset" ? "" : t + d.text));
      },
    });
    if (genRef.current !== gen) return;
    setDraft("");
    setBusy(false);
    abortRef.current = null;
    if (res.aborted) {
      setMessages((m) => [...m, { role: "assistant", content: "", stopped: true }]);
      onInput(q);
    } else if (res.limited) {
      setMessages((m) => m.slice(0, -1));
      markLimitReached(!!res.trialEnded);
    } else if (res.failed) {
      setFailure({
        text: "Couldn’t finish your answer. Check your connection and try again.",
        retry: () => { setMessages((m) => m.slice(0, -1)); setFailure(null); submit(q, context); },
      });
    } else {
      const work: Work = {
        stages: ADVISOR_STAGES.filter((s) => progressRef.current[s] === "done"),
        seconds: Math.max(1, Math.round((performance.now() - started) / 1000)),
        calculations: (res.widgets ?? []).filter((w) => w.type === "figures").map((w) => w.title),
      };
      setMessages((m) => [...m, { id: res.messageId, role: "assistant", content: res.reply, widgets: res.widgets, followUps: res.followUps, citations: res.citations, work }]);
      if (res.thread) threads.upsert(res.thread);
      onThreadSaved?.(res.thread);
    }
    if (res.reply && !res.failed && !res.limited && !res.aborted) toLastQuestion(); else toEnd();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  const lastAnswer = (() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") return i; return -1; })();
  const empty = loaded && !loadError && messages.length === 0 && !busy;

  return (
    <div className="ai-convo">
      <div className="ai-thread">
        {empty && !threadId && <Welcome onPick={begin} disabled={busy || limit.reached} />}
        {empty && threadId && <Welcome onPick={(q) => submit(q)} disabled={busy || limit.reached} />}
        {!loaded && <div className="ai-loading" aria-label="Loading chat"><span className="mh-skel" /><span className="mh-skel" /><span className="mh-skel" /></div>}
        {loadError && <p className="ai-load-error" role="alert">{loadError}</p>}
        {messages.map((m, i) => m.role === "user"
          ? (m.context
            ? <div key={m.id ?? `u${i}`} data-q><ContextCard context={m.context} /></div>
            : <div key={m.id ?? `u${i}`} className="ai-q" data-q><p dir="auto">{m.content}</p></div>)
          : <Answer key={m.id ?? `a${i}`} threadId={threadId ?? ""} msg={m} last={i === lastAnswer} busy={busy || limit.reached} onAsk={(q) => submit(q)} />)}
        {busy && threadId && (draft.trim() ? <DraftAnswer text={draft} /> : <Working progress={progress} insight={insight} />)}
        {failure && <ErrorCard text={failure.text} onRetry={failure.retry} />}
        {limit.reached && loaded && <LimitCard />}
        <div ref={endRef} />
      </div>
      <div className="ai-composer-dock">
        {!empty && <div aria-hidden className="ai-fade" />}
        {composerOpen && <Composer
          value={input}
          onChange={onInput}
          onSubmit={() => (threadId ? submit(input) : begin(input))}
          busy={busy}
          onStop={threadId ? () => abortRef.current?.abort() : undefined}
          placeholder={messages.length ? "Ask a follow-up…" : "Ask HelloMaal anything…"}
          inputRef={inputRef}
          autoFocus={autoFocus}
        />}
      </div>
    </div>
  );
}
