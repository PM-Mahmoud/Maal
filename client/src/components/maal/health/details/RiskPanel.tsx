// Risk profile inside Financial health (Figma page 33: taken 493:4399, not
// taken 493:4521). The questionnaire and its scoring are in settings/risk.
import { useEffect, useRef, useState } from "react";
import { ChartPie, Sparkles } from "lucide-react";
import { RISK_EDUCATION, RiskAssessmentDialog } from "@/components/maal/settings/risk/RiskAssessmentDialog";
import { fetchRiskProfile, type RiskProfileState } from "@/components/maal/settings/risk/api";

export function RiskPanel({ onSaved }: { onSaved: () => void }) {
  const [risk, setRisk] = useState<RiskProfileState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const load = () => {
    setError(null);
    fetchRiskProfile().then(setRisk).catch((e) => setError(e instanceof Error ? e.message : "Could not load your risk profile."));
  };
  useEffect(load, []);
  const result = risk?.result ?? null;
  const taken = result?.completed_at ? new Date(result.completed_at) : null;
  if (error) {
    return <p className="st-err" role="alert">{error} <button type="button" className="hp-link hp-link--u" onClick={load}>Try again</button></p>;
  }
  return (
    <>
      <div className="rk-current">
        <span className="st-flabel">Your risk profile</span>
        <div className="rk-current-row">
          <b>{!risk ? "Loading…" : result ? result.label : "Not started"}</b>
          {taken && !Number.isNaN(taken.getTime()) && (
            <span className="st-badge" data-tone="quiet">Taken {taken.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}</span>
          )}
        </div>
        {result && <p className="st-note">{result.summary}</p>}
      </div>
      <button ref={button} type="button" className={`st-btn st-btn--lg st-btn--block${result ? " st-btn--secondary" : ""}`} disabled={!risk} onClick={() => setOpen(true)}>
        {result ? "Retake the questions" : "Answer the risk questions"}
      </button>
      <div className="rk-used">
        <span className="st-flabel">Where it’s used</span>
        <p><ChartPie aria-hidden />Shown next to your allocation on Investments</p>
        <p><Sparkles aria-hidden />Helps HelloMaal AI explain things in context</p>
      </div>
      <p className="st-note rk-edu">{RISK_EDUCATION} It isn’t part of your HelloMaal Score.</p>
      {open && risk && (
        <RiskAssessmentDialog
          questionnaire={risk.questions}
          initialAnswers={{ ...(risk.result?.answers ?? {}), ...(risk.ageBand && !risk.result?.answers?.age_band ? { age_band: risk.ageBand } : {}) }}
          // Tell the page once the result screen is closed, so it isn't cut short.
          onClose={() => { setOpen(false); if (saved) { setSaved(false); onSaved(); } else setTimeout(() => button.current?.focus()); }}
          onSaved={(r) => { setRisk((s) => (s ? { ...s, result: r } : s)); setSaved(true); }}
        />
      )}
    </>
  );
}
