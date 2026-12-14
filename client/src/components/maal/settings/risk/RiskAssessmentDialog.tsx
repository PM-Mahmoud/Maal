// Risk assessment dialog (Figma page 33: intro 493:4627, question 493:4727,
// "Tell us about you" 493:4850, question 493:4986, complete 493:5109).
// Questions come from the server (lib/risk-profile.js); the band is scored
// server-side on submit. Education only: every screen says the result
// describes how you answered, not what to invest in.
import { useEffect, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { CircleCheck, Gauge, X } from "lucide-react";
import { submitRiskProfile, type RiskQuestion, type RiskQuestionnaire, type RiskResult } from "./api";

type Phase = { kind: "intro" } | { kind: "step"; index: number } | { kind: "complete"; result: RiskResult };

export const RISK_EDUCATION = "Your risk profile describes how you answered. It isn’t a recommendation to buy or sell anything.";

export function RiskAssessmentDialog({ questionnaire, initialAnswers, onClose, onSaved }: {
  questionnaire: RiskQuestionnaire;
  initialAnswers: Record<string, string>;
  onClose: () => void;
  onSaved: (r: RiskResult) => void;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: "intro" });
  const [answers, setAnswers] = useState<Record<string, string>>(initialAnswers);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const steps = questionnaire.steps;
  const total = steps.length;
  const qById = Object.fromEntries(questionnaire.questions.map((q) => [q.id, q]));

  // Move focus to the new heading whenever the screen changes (screen readers
  // announce the next question; keyboard users start at the top).
  const phaseKey = phase.kind === "step" ? `step-${phase.index}` : phase.kind;
  useEffect(() => { if (phase.kind !== "intro") headingRef.current?.focus(); }, [phaseKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (id: string, value: string) => setAnswers((a) => ({ ...a, [id]: value }));

  async function finish() {
    setSaving(true);
    setError(null);
    try {
      const result = await submitRiskProfile(answers);
      onSaved(result);
      setPhase({ kind: "complete", result });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your risk profile. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (phase.kind === "intro") {
    return (
      <Shell onClose={onClose} label="Risk assessment" footer={<>
        <button type="button" className="st-btn st-btn--secondary" onClick={onClose}>Close</button>
        <button type="button" className="st-btn" autoFocus onClick={() => setPhase({ kind: "step", index: 0 })}>Start</button>
      </>}>
        <div className="rk-center">
          <span className="rk-art"><Gauge aria-hidden /></span>
          <DialogPrimitive.Title asChild><h2 className="rk-title">Let’s work out your risk profile</h2></DialogPrimitive.Title>
          <p>
            {questionnaire.questions.length} quick questions about your goals, timeframe and how you feel about ups and downs.
            It takes about two minutes, and you can retake it any time.
          </p>
          <p className="st-note">This is for education only. It describes how you answered, not what you should invest in.</p>
        </div>
      </Shell>
    );
  }

  if (phase.kind === "complete") {
    const r = phase.result;
    return (
      <Shell onClose={onClose} label="Risk assessment" eyebrow="Risk assessment"
        footer={<button type="button" className="st-btn st-btn--block st-btn--lg" onClick={onClose}>Done</button>}>
        <div className="rk-center">
          <span className="rk-art rk-art--done"><CircleCheck aria-hidden /></span>
          <DialogPrimitive.Title asChild>
            <h2 className="rk-title" ref={headingRef} tabIndex={-1}>Your risk profile is {r.label}</h2>
          </DialogPrimitive.Title>
        </div>
        <div className="rk-result"><p>{r.summary} {r.detail}</p></div>
        <p className="st-note" style={{ marginTop: 12 }}>{RISK_EDUCATION}</p>
      </Shell>
    );
  }

  const index = phase.index;
  const step = steps[index];
  const stepQuestions = step.questions.map((id) => qById[id]).filter(Boolean) as RiskQuestion[];
  const complete = stepQuestions.every((q) => !!answers[q.id]);
  const isLast = index === total - 1;
  const back = () => setPhase(index === 0 ? { kind: "intro" } : { kind: "step", index: index - 1 });
  const next = () => { if (!complete) return; if (isLast) void finish(); else setPhase({ kind: "step", index: index + 1 }); };
  const multi = stepQuestions.length > 1;

  return (
    <Shell onClose={onClose} label="Risk assessment" eyebrow={`Risk assessment · Question ${index + 1} of ${total}`}
      progress={{ at: index + 1, total }}
      footer={<>
        <button type="button" className="st-btn st-btn--secondary" onClick={back} disabled={saving}>Back</button>
        <button type="button" className="st-btn" onClick={next} disabled={!complete || saving}>
          {saving ? "Saving…" : isLast ? "See my profile" : "Next"}
        </button>
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); next(); }}>
        <DialogPrimitive.Title asChild>
          <h2 className="rk-title rk-title--q" ref={headingRef} tabIndex={-1}>{multi ? step.title : stepQuestions[0]?.title ?? step.title}</h2>
        </DialogPrimitive.Title>
        {stepQuestions.map((q) => <Question key={q.id} q={q} showTitle={multi} value={answers[q.id]} onChange={(v) => set(q.id, v)} />)}
        {error && <p className="st-err" role="alert" style={{ marginTop: 12 }}>{error}</p>}
      </form>
    </Shell>
  );
}

/** Short answers (age bands) as chips, longer ones as radio cards. */
function Question({ q, showTitle, value, onChange }: { q: RiskQuestion; showTitle: boolean; value?: string; onChange: (v: string) => void }) {
  const chips = q.options.length <= 6 && q.options.every((o) => o.label.length <= 14);
  return (
    <fieldset className="rk-q">
      <legend className={showTitle ? "rk-q-title" : "sr-only"}>{q.title}</legend>
      {chips ? (
        <div className="st-chips">
          {q.options.map((o) => (
            <label key={o.value} className="st-chip rk-chip" data-on={value === o.value}>
              <input type="radio" className="sr-only" name={q.id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
              {o.label}
            </label>
          ))}
        </div>
      ) : (
        <div className="rk-options">
          {q.options.map((o) => (
            <label key={o.value} className="rk-option" data-on={value === o.value}>
              <input type="radio" name={q.id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

function Shell({ onClose, label, eyebrow, progress, footer, children }: {
  onClose: () => void; label: string; eyebrow?: string; progress?: { at: number; total: number }; footer: ReactNode; children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="st-scrim" />
        <DialogPrimitive.Content className="mh st-dialog rk-dialog" aria-describedby={undefined} aria-label={label}>
          <div className="st-dialog-head">
            {eyebrow ? <p className="st-eyebrow">{eyebrow}</p> : <span />}
            <DialogPrimitive.Close className="st-iconbtn" aria-label="Close"><X aria-hidden /></DialogPrimitive.Close>
          </div>
          {progress && (
            <div className="rk-progress" role="progressbar" aria-label="Progress" aria-valuemin={1} aria-valuemax={progress.total} aria-valuenow={progress.at}>
              {Array.from({ length: progress.total }, (_, i) => <span key={i} data-on={i < progress.at} />)}
            </div>
          )}
          {children}
          <div className="st-dialog-foot">{footer}</div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
