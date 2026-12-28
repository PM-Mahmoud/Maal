// Step panel (Figma 328:711, ⋯ 328:1500), Personalise this step (329:1782,
// add context 329:1837, doesn't apply 329:1873) and every step action with
// its toast (329:1909). Drawer on desktop, bottom sheet on phones.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import * as Dialog from "@radix-ui/react-dialog";
import { toast } from "sonner";
import {
  ArrowLeft, ArrowUp, BadgeCheck, CircleCheck, CircleSlash, Clock3, EyeOff, Landmark, Lightbulb, MessageSquareText, Play, RotateCcw,
  Sparkles, X,
} from "lucide-react";
import { DrawnTick } from "@/components/maal/motion/Marks";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { openAddAccount } from "@/components/maal/accounts/api";
import { saveStepContext, updateRecommendationAction, type RecommendationAction, type StepStatus } from "@/lib/recommendation-actions.functions";
import type { SectionKey } from "@/components/maal/settings/api";
import { FH_TOASTER, StepMenu, categoryOf, maskMoney, money, type StepMenuAction } from "./ui";

const opts = (icon: ReactNode) => ({ toasterId: FH_TOASTER, icon, duration: 5000 });

/** A question for HelloMaal AI that carries the step and the member's own context. */
function stepQuestion(step: RecommendationAction, extra?: string) {
  const ctx = step.user_context ? ` About my situation: ${step.user_context}` : "";
  return extra ? `${extra} (About my step “${step.title}”.${ctx})` : `Can you explain this step for me: “${step.title}”?${ctx}`;
}

export function askAboutStep(step: RecommendationAction, extra?: string) {
  openAdvisorPopup({ question: stepQuestion(step, extra) });
}

/**
 * Step changes with toasts and Undo. `onChange` swaps the updated step into
 * the page; `onReload` re-reads the page when a change can move other steps.
 */
export function useStepActions({ onChange, onReload }: { onChange: (s: RecommendationAction) => void; onReload: () => void }) {
  const [personalise, setPersonalise] = useState<RecommendationAction | null>(null);

  async function move(step: RecommendationAction, status: StepStatus, reason?: "not_applicable" | "dismissed") {
    try {
      const updated = await updateRecommendationAction(step.id, status, reason);
      onChange(updated);
      return updated;
    } catch (e) {
      toast(e instanceof Error ? e.message : "We couldn’t update that step.", { toasterId: FH_TOASTER });
      return null;
    }
  }
  const undo = (updated: RecommendationAction) => ({ label: "Undo", onClick: () => { void move(updated, "pending"); } });

  const actions = {
    async start(step: RecommendationAction) {
      if (step.status !== "pending") return step;
      const u = await move(step, "in_progress");
      if (u) toast("Step moved to In progress", opts(<Play aria-hidden />));
      return u;
    },
    async done(step: RecommendationAction) {
      const u = await move(step, "completed");
      if (u) { toast("Step marked done", { ...opts(<CircleCheck aria-hidden />), action: undo(u) }); onReload(); }
      return u;
    },
    async notApplicable(step: RecommendationAction) {
      const u = await move(step, "dismissed", "not_applicable");
      if (u) toast("Step moved to Dismissed", { ...opts(<EyeOff aria-hidden />), action: undo(u) });
      return u;
    },
    async restore(step: RecommendationAction) {
      const u = await move(step, "pending");
      if (u) toast("Step moved back to To do", opts(<RotateCcw aria-hidden />));
      return u;
    },
    async saveContext(step: RecommendationAction, text: string) {
      try {
        const u = await saveStepContext(step.id, text);
        onChange(u);
        toast("Details saved", opts(<BadgeCheck aria-hidden />));
        return u;
      } catch (e) {
        toast(e instanceof Error ? e.message : "We couldn’t save that.", { toasterId: FH_TOASTER });
        return null;
      }
    },
    personalise: (step: RecommendationAction) => setPersonalise(step),
    menu(step: RecommendationAction, a: StepMenuAction) {
      if (a === "ask") askAboutStep(step);
      else if (a === "personalise") setPersonalise(step);
      else void actions.restore(step);
    },
  };

  const dialog = (
    <PersonaliseDialog step={personalise} onClose={() => setPersonalise(null)}
      onContext={async (t) => { if (personalise && await actions.saveContext(personalise, t)) setPersonalise(null); }}
      onNotApplicable={async () => { if (personalise && await actions.notApplicable(personalise)) setPersonalise(null); }}
      onDone={async () => { if (personalise && await actions.done(personalise)) setPersonalise(null); }} />
  );
  return { ...actions, dialog };
}
export type StepActions = ReturnType<typeof useStepActions>;

/** Right-hand step panel; a bottom sheet under 768px. */
export function StepPanel({ step, updatedAt, onClose, actions, onEdit }: {
  step: RecommendationAction | null; updatedAt: string; onClose: () => void; actions: StepActions; onEdit: (section: SectionKey) => void;
}) {
  const [q, setQ] = useState("");
  const cat = step ? categoryOf(step) : null;
  const Icon = cat?.icon;
  // Marking a step done ticks the button and crosses the title off, then closes the panel.
  // Holds the step's status from before the tick, so the other button doesn't change under it.
  const [ticked, setTicked] = useState<StepStatus | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stepId = step?.id;
  useEffect(() => () => { clearTimeout(timer.current); setTicked(null); }, [stepId]);
  const finish = async (s: RecommendationAction) => {
    if (ticked || !(await actions.done(s))) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { onClose(); return; }
    setTicked(s.status);
    timer.current = setTimeout(onClose, 800);
  };
  const closed = !ticked && (step?.status === "completed" || step?.status === "dismissed");
  const updated = new Date(step?.updated_at || updatedAt);
  return (
    <Dialog.Root open={!!step} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fh-scrim fh-scrim--drawer" />
        <Dialog.Content className="mh hp fh-drawer" aria-describedby={undefined} tabIndex={-1}
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}>
          {step && cat && Icon && (
            <>
              <span className="fh-grabber" aria-hidden />
              <div className="fh-drawer-bar">
                <span className="fh-label"><Icon aria-hidden strokeWidth={1.75} />{cat.label}</span>
                <span className="fh-spacer" />
                <StepMenu step={step} className="fh-iconbtn" onAction={(a) => actions.menu(step, a)} />
                <Dialog.Close className="fh-iconbtn" aria-label="Close"><X aria-hidden /></Dialog.Close>
              </div>
              <div className="fh-drawer-body">
                <section className="fh-pcard" aria-labelledby="fh-about-h">
                  <p className="fh-label" id="fh-about-h">About this step</p>
                  <Dialog.Title className="fh-ptitle"><span className={ticked ? "mo-crossed" : undefined}>{step.title}</span></Dialog.Title>
                  <p className="fh-ptext">{maskMoney(step.about || step.description)}</p>
                  {step.rows.length > 0 && (
                    <dl className="fh-rows">
                      {step.rows.map((r) => (
                        <div key={r.label}>
                          <dt>{r.label}</dt>
                          <dd>{r.money && r.value != null ? <span className={r.public ? undefined : "mh-amount"}>{money(r.value)}</span> : r.text}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {step.note && <p className="fh-ptext fh-muted">{step.note}</p>}
                  {step.user_context && (
                    <div className="fh-context">
                      <p className="fh-label">Your context</p>
                      <p>{step.user_context}</p>
                    </div>
                  )}
                  {!closed && <button type="button" className="hp-btn hp-btn--block" onClick={() => actions.personalise(step)}>Personalise details</button>}
                  {step.link && (
                    step.link.action === "add-account"
                      ? <button type="button" className="hp-link" onClick={() => openAddAccount()}>{step.link.label}</button>
                      : step.link.search?.edit
                      ? <button type="button" className="hp-link" onClick={() => onEdit(step.link?.search?.edit as SectionKey)}>{step.link.label}</button>
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      : step.link.to && <Link to={step.link.to} search={step.link.search as any} className="hp-link">{step.link.label}</Link>
                  )}
                  <p className="fh-updated"><Clock3 aria-hidden />Updated {updated.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}, {updated.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).toLowerCase()}{step.source ? ` · ${step.source}` : ""}</p>
                </section>
                {step.considerations.length > 0 && (
                  <section className="fh-pcard" aria-labelledby="fh-consider-h">
                    <p className="fh-label" id="fh-consider-h">Things to consider</p>
                    <ul className="fh-consider">
                      {step.considerations.map((c) => (
                        <li key={c.title}><span className="fh-tile fh-tile--xs"><Lightbulb aria-hidden /></span><div><b>{c.title}</b><p>{c.body}</p></div></li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
              <div className="fh-drawer-foot">
                {closed ? (
                  <button type="button" className="hp-btn hp-btn--block" onClick={() => void actions.restore(step)}>Move back to To do</button>
                ) : (
                  <div className="fh-foot-btns">
                    {(ticked ?? step.status) === "pending"
                      ? <button type="button" className="hp-btn" onClick={() => void actions.start(step)}>Mark in progress</button>
                      : <button type="button" className="hp-btn" onClick={() => void actions.restore(step)}>Move to To do</button>}
                    <button type="button" className="hp-btn hp-btn--ink" onClick={() => void finish(step)}>{ticked ? <><DrawnTick />Done</> : "Mark done"}</button>
                  </div>
                )}
                <form className="fh-ask" onSubmit={(e) => { e.preventDefault(); askAboutStep(step, q.trim() || undefined); setQ(""); }}>
                  <Sparkles aria-hidden />
                  <label htmlFor="fh-ask-input" className="sr-only">Ask HelloMaal AI about this step</label>
                  <input id="fh-ask-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask HelloMaal AI about this step" maxLength={500} />
                  <button type="submit" aria-label="Ask"><ArrowUp aria-hidden /></button>
                </form>
                <p className="fh-fine">Answers can be wrong. Check important details.</p>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Personalise this step: options, then add context (two screens). */
function PersonaliseDialog({ step, onClose, onContext, onNotApplicable, onDone }: {
  step: RecommendationAction | null; onClose: () => void; onContext: (t: string) => void; onNotApplicable: () => void; onDone: () => void;
}) {
  const [screen, setScreen] = useState<"options" | "context" | "na">("options");
  const [text, setText] = useState("");
  const [lastId, setLastId] = useState<string | null>(null);
  if (step && step.id !== lastId) { setLastId(step.id); setScreen("options"); setText(step.user_context ?? ""); }
  const back = () => (screen === "options" ? onClose() : setScreen("options"));
  return (
    <Dialog.Root open={!!step} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Content className="mh hp fh-full" aria-describedby={undefined} tabIndex={-1}
          onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus(); }}>
          <div className="fh-full-bar">
            <button type="button" className="fh-iconbtn fh-iconbtn--line" onClick={back} aria-label={screen === "options" ? "Close" : "Back"}><ArrowLeft aria-hidden /></button>
            <span className="fh-count">{screen === "options" ? "1 of 2" : "2 of 2"}</span>
            <Dialog.Close className="fh-iconbtn fh-iconbtn--line" aria-label="Close"><X aria-hidden /></Dialog.Close>
          </div>
          <div className="fh-full-body">
            {screen === "options" && (
              <>
                <Dialog.Title className="fh-full-title">Personalise this step</Dialog.Title>
                <p className="fh-full-sub">Share more about your situation so HelloMaal can make this step more relevant to you.</p>
                <ul className="fh-options">
                  <li><button type="button" onClick={() => setScreen("context")}><span className="fh-tile fh-tile--sm"><MessageSquareText aria-hidden /></span>Add context about my situation</button></li>
                  <li><button type="button" onClick={() => { onClose(); openAddAccount(); }}><span className="fh-tile fh-tile--sm"><Landmark aria-hidden /></span>Add missing accounts</button></li>
                  <li><button type="button" onClick={() => setScreen("na")}><span className="fh-tile fh-tile--sm"><EyeOff aria-hidden /></span>This step doesn’t apply to me</button></li>
                  <li><button type="button" onClick={onDone}><span className="fh-tile fh-tile--sm"><CircleCheck aria-hidden /></span>Mark this step as done</button></li>
                </ul>
                <p className="fh-full-note">Add missing accounts opens the Add account window.</p>
              </>
            )}
            {screen === "context" && step && (
              <form onSubmit={(e) => { e.preventDefault(); onContext(text); }}>
                <Dialog.Title className="fh-full-title">Add context</Dialog.Title>
                <p className="fh-full-sub">Tell HelloMaal anything that changes this step for you. It stays with this step and goes with your questions to HelloMaal AI about it.</p>
                <label htmlFor="fh-ctx" className="fh-flabel">About “{step.title}”</label>
                <textarea id="fh-ctx" className="fh-textarea" rows={5} maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
                  placeholder="For example: my employer pays 15% super, or we plan to buy a home in two years." />
                <p className="fh-full-note fh-left">{500 - text.length} characters left. Don’t include account numbers.</p>
                <div className="fh-full-actions">
                  <button type="button" className="hp-btn" onClick={() => setScreen("options")}>Back</button>
                  <button type="submit" className="hp-btn hp-btn--ink">Save context</button>
                </div>
              </form>
            )}
            {screen === "na" && step && (
              <>
                <Dialog.Title className="fh-full-title">This step doesn’t apply to me</Dialog.Title>
                <p className="fh-full-sub">We’ll move “{step.title}” to Dismissed and stop showing it in your plan. You can move it back at any time.</p>
                <div className="fh-full-actions">
                  <button type="button" className="hp-btn" onClick={() => setScreen("options")}>Back</button>
                  <button type="button" className="hp-btn hp-btn--ink" onClick={onNotApplicable}><CircleSlash aria-hidden />Dismiss this step</button>
                </div>
              </>
            )}
          </div>
          <p className="fh-full-foot">HelloMaal does not provide financial advice. Any information provided by HelloMaal is for educational purposes only. You should do your own research. Investing is risky and you can lose all of your money.</p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
