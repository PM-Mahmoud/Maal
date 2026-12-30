import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from "react";
import { Link } from "@tanstack/react-router";
import { advisorDraftKey, supabaseAuth } from "@/integrations/api";
import {
  AlertCircle, ArrowUp, ArrowUpRight, Check, ChevronDown, ChevronUp, CircleCheck, Copy, Hourglass,
  LayoutDashboard, LoaderCircle, Lock, Mic, RefreshCw, Sparkles, Square, ThumbsDown, ThumbsUp,
} from "lucide-react";
import {
  ADVISOR_STAGES, getThreadMessages, saveMessageFeedback,
  type AdvisorStage, type Citation, type FeedbackRating,
} from "@/lib/advisor.functions";
import { addWidget, widgetsOnHome, type WidgetSpec } from "@/lib/widgets.functions";
import { fetchProfile } from "@/lib/profile";
import { MaalMark } from "@/components/maal/MaalMark";
import { askHistory, financialYearLabel } from "../../../../../shared/ai-chats.mjs";
import { CLOSE_AI_EVENT, aiToast, useAiLimit, useKeptQuestion, type AiContext } from "./api";
import { getTurn, onTurnDone, startChat, startTurn, stopTurn, useTurn, type Details, type Progress, type Turn, type TurnResult } from "./turns";
import { GlassBar } from "@/components/maal/app/GlassBar";
import { TrainingNotice } from "@/components/maal/app/TrainingNotice";
import { DrawnTick, Thinking } from "@/components/maal/motion/Marks";
import { AnswerText, Money } from "./Markdown";
import { AiWidget } from "./Widget";
import { isMoneyChart } from "./MoneyChart";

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

type Work = { stages: AdvisorStage[]; details: Details; seconds: number; calculations: string[] };

/** Try asking (Figma 370:4440). Australian, profit-based starters. */
export const TRY_ASKING = [
  "How is my spending against last month?",
  "How long could my cash last?",
  "What bills are coming up?",
  "How fast can I clear my HECS?",
];

function stepCopy(stage: AdvisorStage, done: boolean, detail?: string) {
  const fy = financialYearLabel();
  const c: Record<AdvisorStage, [string, string, string]> = {
    retrieving_data: ["Reviewing your financial snapshot", "Looking at your accounts, investments, super and goals.", "Looked at your accounts, investments, super and goals."],
    checking_constants: ["Applying Australian rules", `Using the ${fy} tax and super figures.`, `Used the ${fy} tax and super figures.`],
    consulting: ["Getting a second look", "Asking a stronger AI model how to approach this.", "Asked a stronger AI model how to approach this."],
    drafting: ["Drafting your answer", "Putting your answer together.", "Put your answer together."],
    verifying: ["Checking the numbers", "Checking every figure against your data.", "Checked every figure against your data."],
    revising: ["Tidying up the answer", "Fixing anything the check found.", "Fixed what the check found."],
  };
  return { title: c[stage][0], desc: done ? detail || c[stage][2] : c[stage][1] };
}

/** "Working on your answer" steps, open on the page with no box; insight chats say "Generating insight", closed. */
function Working({ progress, details, insight }: { progress: Progress; details: Details; insight: boolean }) {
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
            const { title, desc } = stepCopy(s, done, details[s]);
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
            const { title, desc } = stepCopy(s, true, work.details[s]);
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

/** Home scrolls to its saved widgets as it opens; when it is already at #saved the address doesn't change, so scroll here. */
function showSaved() {
  window.dispatchEvent(new Event(CLOSE_AI_EVENT));
  document.getElementById("saved")?.scrollIntoView({ block: "start" });
  document.getElementById("mh-saved-label")?.focus({ preventScroll: true });
}

function AddToDashboard({ widget }: { widget: WidgetSpec }) {
  const [state, setState] = useState<"idle" | "busy" | "added" | "exists">("idle");
  const [drop, setDrop] = useState("");
  const saved = useSyncExternalStore(widgetsOnHome.subscribe, widgetsOnHome.get, widgetsOnHome.get)?.has(widget.source) ?? null;
  const onHome = saved ?? (state === "added" || state === "exists");
  const link = useRef<HTMLAnchorElement>(null);
  // The link replaces the button, so keyboard focus carries over unless it has moved on.
  const clicked = useRef(false);
  useEffect(() => {
    if (!onHome || !clicked.current) return;
    clicked.current = false;
    if (!document.activeElement || document.activeElement === document.body) link.current?.focus({ preventScroll: true });
  }, [onHome]);

  async function add() {
    setState("busy");
    clicked.current = true;
    const result = await addWidget(widget.source, widget.title).catch(() => "failed" as const);
    setState(result === "failed" ? "idle" : result);
    if (result !== "failed") return setDrop(result === "added" ? "Added to Home" : "Already on Home");
    clicked.current = false;
    aiToast("Couldn’t add that to your dashboard. Try again.", "error");
  }

  return (
    <>
      {/* Saved widgets sit at the foot of Home, so say it is there and link to it. */}
      {onHome ? (
        <Link ref={link} to="/app" hash="saved" className="ai-btn ai-btn--sm" onClick={showSaved}>
          <Check aria-hidden />{state === "added" ? "Added. See it on Home" : "Already on Home. See it"}
        </Link>
      ) : (
        <button type="button" className="ai-btn ai-btn--sm" disabled={state === "busy"} onClick={add}>
          <LayoutDashboard aria-hidden />Add to Dashboard
        </button>
      )}
      <span className="ai-drop-spot" role="status">
        {drop && <AddedDrop text={drop} onDone={() => setDrop("")} />}
      </span>
    </>
  );
}

/** A drop of liquid glass that lands on the chart once it is on Home, then goes. */
function AddedDrop({ text, onDone }: { text: string; onDone: () => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    // The question box is stuck over the foot of the chat; the spot's scroll margin clears it.
    ref.current?.parentElement?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const timer = setTimeout(() => done.current(), 2600);
    return () => clearTimeout(timer);
  }, []);
  return (
    <span ref={ref} className="ai-drop">
      <GlassBar className="ai-drop-bar"><span className="ai-drop-text"><DrawnTick />{text}</span></GlassBar>
    </span>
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
  // Figure cards and charts that open with a figure lead the answer; other charts follow it.
  const cards = msg.widgets?.filter((w) => w.type === "figures") ?? [];
  const charts = msg.widgets?.filter((w) => w.type !== "figures") ?? [];
  const chart = (w: WidgetSpec, i: number) => (
    <AiWidget key={i} widget={w} action={w.canSave !== false ? <AddToDashboard widget={w} /> : undefined} />
  );
  return (
    <div className="ai-answer">
      {msg.work && <WorkSummary work={msg.work} />}
      {cards.map((w, i) => <AiWidget key={`f${i}`} widget={w} />)}
      {charts.filter(isMoneyChart).map(chart)}
      <AnswerText text={msg.content} />
      {charts.filter((w) => !isMoneyChart(w)).map(chart)}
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
function LimitCard({ questionSaved }: { questionSaved: boolean }) {
  const limit = useAiLimit();
  return (
    <div className="ai-limit" role="status">
      <p className="ai-limit-title">
        {limit.trialEnded ? <Lock aria-hidden /> : <Hourglass aria-hidden />}
        {limit.trialEnded ? "Join HelloMaal to keep using HelloMaal AI" : "You’ve reached this month’s HelloMaal AI limit"}
      </p>
      <p>
        {limit.trialEnded
          ? "Your chats are saved and will be here when you join."
          : `It resets on ${limit.resetLabel}. Everything else in HelloMaal keeps working as usual.`}
        {questionSaved && !limit.trialEnded && " Your question is saved in this chat."}
      </p>
      {limit.trialEnded
        ? <a href="/subscribe" className="ai-btn ai-btn--primary ai-btn--sm">Join HelloMaal</a>
        : <Link to="/app/settings/membership" className="ai-btn ai-btn--sm">See your membership</Link>}
    </div>
  );
}

function ErrorCard({ title = "Something went wrong", text, onRetry }: { title?: string; text: string; onRetry: () => void }) {
  return (
    <div className="ai-error" role="alert">
      <p className="ai-error-title"><AlertCircle aria-hidden />{title}</p>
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
          value={value}
          autoFocus={autoFocus}
          readOnly={locked}
          maxLength={2000}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              // A held key sends once, and never what Stop just put back.
              if (!locked && !e.repeat) onSubmit();
            }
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
          {/* The keys keep these two apart: as one button, a press on Stop also sent the form. */}
          {busy && onStop ? (
            <button key="stop" type="button" className="ai-send" onClick={onStop} aria-label="Stop answering" title="Stop"><Square aria-hidden /></button>
          ) : (
            <button key="send" type="submit" className="ai-send" disabled={locked || !value.trim() || busy} aria-label="Send" title="Send"><ArrowUp aria-hidden /></button>
          )}
        </div>
      </form>
      <p className="ai-composer-note">General information only, not financial advice. <a href="/ai-transparency">See how our AI works.</a></p>
    </div>
  );
}

/** Welcome + Try asking (Figma 370:4440), shown before the first question. */
export function Welcome({ onPick, disabled, limited }: { onPick: (q: string) => void; disabled: boolean; limited: boolean }) {
  const [name, setName] = useState("");
  useEffect(() => {
    fetchProfile().then((p) => {
      const first = (p?.display_name || "").trim().split(/[\s._-]+/)[0] || "";
      setName(first ? first.charAt(0).toUpperCase() + first.slice(1) : "");
    });
  }, []);
  return (
    <div className="ai-welcome" data-limited={limited || undefined}>
      <div className="ai-welcome-hero">
        <MaalMark size={36} />
        <h2 className="ai-welcome-title">{name ? `Welcome back, ${name}!` : "Welcome back!"}</h2>
        {!limited && <p>Ask about your spending, super, goals or anything in your HelloMaal account.</p>}
      </div>
      {/* At the monthly limit none of these can be asked, so the limit card has the room. */}
      {!limited && <div className="ai-try">
        <p className="ai-kicker">Try asking</p>
        {TRY_ASKING.map((q) => (
          <button key={q} type="button" className="ai-try-chip" onClick={() => onPick(q)} disabled={disabled}>
            <Sparkles aria-hidden />{q}
          </button>
        ))}
      </div>}
    </div>
  );
}

/**
 * A chat: the welcome before the first question (threadId null), then the
 * questions, working steps, answers, limit and error cards, and the
 * composer. Keyed by threadId. The first question of a new chat creates the
 * chat and hands over to `onOpen(id)`. The answer itself is written in
 * turns.ts, so it goes on when this view closes.
 */
export function Conversation({
  threadId, onOpen, autoFocus, initial,
}: {
  threadId: string | null;
  /** New chat only: ask this straight away (Ask bar, ⌘/, card sparkles). */
  initial?: { question: string; context?: AiContext | null } | null;
  onOpen: (id: string) => void;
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
  const [starting, setStarting] = useState(false);
  const turn = useTurn(threadId);
  const busy = starting || !!turn;
  const draft = turn?.draft ?? "";
  const [failure, setFailure] = useState<{ text: string; retry: () => void } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const msgsRef = useRef<Msg[]>([]);
  msgsRef.current = messages;
  const genRef = useRef(0);
  /** Stops this view listening for its answer; the answer itself goes on. */
  const detachRef = useRef<() => void>(() => {});
  /** When an answer was last stopped: Send then sits where Stop was. */
  const stoppedAt = useRef(-Infinity);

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
    setMessages([]); setFailure(null); setLoadError(null);
    draftKeyRef.current = null;
    if (!threadId) { canCompose.current = true; setComposerOpen(true); setLoaded(true); setInput(""); return; }
    canCompose.current = false; setComposerOpen(false);
    setLoaded(false); setInput("");
    const { data: { subscription } } = supabaseAuth.onAuthStateChange((_event, session) => {
      if (genRef.current !== gen) return;
      if (session && draftKeyRef.current === advisorDraftKey(String(session.user.id), threadId)) return;
      // Signed out, or a different account signed in: drop everything in flight.
      detachRef.current();
      genRef.current++; canCompose.current = false; draftKeyRef.current = null;
      setMessages([]); setInput(""); setComposerOpen(false); setLoaded(false);
    });
    const load = async () => {
      const early = getTurn(threadId);
      const rows = await getThreadMessages({ threadId });
      // Answered while the chat was loading: read it again, now with the answer.
      return early && !getTurn(threadId) ? getThreadMessages({ threadId }) : rows;
    };
    Promise.all([supabaseAuth.getSession(), load()]).then(([{ data: { session } }, rows]) => {
      if (genRef.current !== gen) return;
      if (!session) throw Object.assign(new Error("Not signed in"), { status: 401 });
      const key = advisorDraftKey(String(session.user.id), threadId);
      draftKeyRef.current = key;
      const list = rows as Msg[];
      const running = getTurn(threadId);
      const last = list[list.length - 1];
      const listed = !running || list.some((m) => m.id && m.id === running.questionId) || (last?.role === "user" && last.content === running.question);
      setMessages(listed ? list : [...list, { role: "user", content: running.question, context: running.context ?? undefined }]);
      if (running) detachRef.current = onTurnDone(threadId, finish);
      try { setInput(localStorage.getItem(key) || ""); } catch { /* storage unavailable */ }
      canCompose.current = true; setComposerOpen(true);
      setLoaded(true);
      toEnd(false);
    }).catch((e: { status?: number }) => {
      if (genRef.current !== gen) return;
      setLoaded(true);
      setLoadError(e?.status === 404 ? "This chat no longer exists." : "Couldn’t load this chat. Check your connection and try again.");
    });
    return () => { subscription.unsubscribe(); detachRef.current(); genRef.current++; canCompose.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  function onInput(v: string) {
    if (!canCompose.current) return;
    setInput(v);
    const key = draftKeyRef.current;
    if (!threadId || !key) return;
    try { if (v) localStorage.setItem(key, v); else localStorage.removeItem(key); } catch { /* ignore */ }
  }

  // A question the limit stopped (asked from the Ask bar): keep it in the composer.
  const [keptQuestion, clearKept] = useKeptQuestion();
  useEffect(() => {
    if (threadId || !keptQuestion) return;
    setInput(keptQuestion);
    clearKept();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, keptQuestion]);

  // New chat: create it and ask, then hand over to the chat's own view.
  async function begin(text: string, context?: AiContext | null) {
    const q = text.trim();
    if (!q || busy) return;
    if (limit.reached) { setInput(q); return; }
    setStarting(true); setFailure(null);
    setMessages([{ role: "user", content: q, context: context ?? undefined }]);
    const gen = genRef.current;
    try {
      const id = await startChat(q, context);
      // Closed meanwhile: the answer is still written and saved to the chat.
      if (genRef.current !== gen) return;
      setInput("");
      onOpen(id);
    } catch {
      setStarting(false);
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

  function submit(text: string, context?: AiContext | null) {
    const q = text.trim();
    if (!q || busy || !threadId || !canCompose.current || limit.reached) return;
    // Asking an unanswered question again doesn't add it to the chat twice.
    const { history, repeat } = askHistory(msgsRef.current, q);
    const shown = msgsRef.current.filter((m) => !m.stopped);
    const card = context ?? [...shown].reverse().find((m) => m.context)?.context ?? null;
    setFailure(null); setInput("");
    try { if (draftKeyRef.current) localStorage.removeItem(draftKeyRef.current); } catch { /* ignore */ }
    if (repeat) setMessages((m) => (m[m.length - 1]?.stopped ? m.slice(0, -1) : m));
    else setMessages((m) => [...m, { role: "user", content: q, context: context ?? undefined }]);
    startTurn({ threadId, question: q, context, card, history, questionId: repeat ? shown[shown.length - 1].id : undefined });
    detachRef.current = onTurnDone(threadId, finish);
    toEnd();
  }

  /** The answer, a stop, the limit or a failure, for a question in this chat. */
  function finish({ question, questionId, context }: Turn, res: TurnResult) {
    const answer: Msg | null = res.aborted ? { role: "assistant", content: "", stopped: true }
      : res.limited || res.failed ? null
        : {
          id: res.messageId, role: "assistant", content: res.reply, widgets: res.widgets, followUps: res.followUps, citations: res.citations,
          work: { stages: res.stages, details: res.details, seconds: res.seconds, calculations: (res.widgets ?? []).filter((w) => w.type === "figures").map((w) => w.title) },
        };
    setMessages((m) => {
      const asked = m.map((x, i) => (i === m.length - 1 && x.role === "user" && questionId ? { ...x, id: questionId } : x));
      // A chat opened as its answer was saved already has it.
      return answer && !(answer.id && m.some((x) => x.id === answer.id)) ? [...asked, answer] : asked;
    });
    if (res.aborted) { stoppedAt.current = performance.now(); onInput(question); }
    if (res.failed) {
      setFailure({ text: "Couldn’t finish your answer. Check your connection and try again.", retry: () => retryRef.current(question, context) });
    }
    if (answer && !res.aborted) toLastQuestion(); else toEnd();
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  // Retry with the chat as it is when pressed, not as it was when the answer failed.
  const retryRef = useRef(submit);
  retryRef.current = submit;

  // The first words of a draft: bring the question to the top, so the answer grows in view.
  const drafting = !!draft;
  useEffect(() => {
    if (drafting) toLastQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drafting]);

  const lastAnswer = (() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "assistant") return i; return -1; })();
  // Left before the answer came, or the limit was reached: the question waits here.
  const lastMsg = messages[messages.length - 1];
  const unanswered = threadId && loaded && !busy && lastMsg?.role === "user" ? lastMsg : null;
  const empty = loaded && !loadError && messages.length === 0 && !busy;

  return (
    <div className="ai-convo">
      <div className="ai-thread">
        {empty && !threadId && <Welcome onPick={begin} disabled={busy} limited={limit.reached} />}
        {empty && threadId && <Welcome onPick={(q) => submit(q)} disabled={busy} limited={limit.reached} />}
        {!loaded && <div className="ai-loading" aria-label="Loading chat"><span className="mh-skel" /><span className="mh-skel" /><span className="mh-skel" /></div>}
        {loadError && <p className="ai-load-error" role="alert">{loadError}</p>}
        {messages.map((m, i) => m.role === "user"
          ? (m.context
            ? <div key={m.id ?? `u${i}`} data-q><ContextCard context={m.context} /></div>
            : <div key={m.id ?? `u${i}`} className="ai-q" data-q><p dir="auto">{m.content}</p></div>)
          : <Answer key={m.id ?? `a${i}`} threadId={threadId ?? ""} msg={m} last={i === lastAnswer} busy={busy || limit.reached} onAsk={(q) => submit(q)} />)}
        {busy && threadId && (draft.trim() ? <DraftAnswer text={draft} /> : <Working progress={turn?.progress ?? {}} details={turn?.details ?? {}} insight={!!messages[0]?.context} />)}
        {failure && <ErrorCard text={failure.text} onRetry={failure.retry} />}
        {unanswered && !failure && !limit.reached && (
          <ErrorCard title="This question wasn’t answered" text="The answer didn’t finish. Your question is saved, so you can ask it again."
            onRetry={() => submit(unanswered.content, unanswered.context)} />
        )}
        {limit.reached && loaded && <LimitCard questionSaved={!!unanswered?.id} />}
        {/* Asked once the first answer is in, so it never stands in front of a question. */}
        {messages.length === 2 && !busy && lastAnswer === 1 && !messages[1].stopped && <TrainingNotice />}
        <div ref={endRef} />
      </div>
      <div className="ai-composer-dock">
        {!empty && <div aria-hidden className="ai-fade" />}
        {composerOpen && <Composer
          value={input}
          onChange={onInput}
          onSubmit={() => {
            // The second click of a double click on Stop lands on Send.
            if (performance.now() - stoppedAt.current < 600) return;
            if (threadId) submit(input); else begin(input);
          }}
          busy={busy}
          onStop={threadId ? () => stopTurn(threadId) : undefined}
          placeholder={messages.length ? "Ask a follow-up…" : "Ask HelloMaal anything…"}
          inputRef={inputRef}
          autoFocus={autoFocus}
        />}
      </div>
    </div>
  );
}
