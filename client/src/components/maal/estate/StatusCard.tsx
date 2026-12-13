import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Upload } from "lucide-react";
import { SECTION_START, WIZARD_PATH, type ActiveEstate, type Submission } from "./api";
import { SignedUploadDialog } from "./dialogs";

const DRAFT_TIMELINE: Submission["timeline"] = [
  { key: "draft", label: "Draft", state: "current" },
  { key: "submitted", label: "Submitted", state: "upcoming" },
  { key: "in_review", label: "In review", state: "upcoming" },
  { key: "ready_to_sign", label: "Ready to sign", state: "upcoming" },
  { key: "signed", label: "Signed", state: "upcoming" },
];

export function Timeline({ steps }: { steps: Submission["timeline"] }) {
  return (
    <ol className="es-timeline" aria-label="Will progress">
      {steps.map((s) => (
        <li key={s.key} data-state={s.state} aria-current={s.state === "current" || s.state === "attention" ? "step" : undefined}>
          <span className="es-timeline-bar" aria-hidden />
          <span>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

/** Submission status with what happens next (Overview and Documents tabs). */
export function StatusCard({ state, compact }: { state: ActiveEstate; compact?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const s = state.submission;
  const nextStep = state.progress.next;

  let title: string; let next: string; let action: React.ReactNode = null;
  if (!s) {
    if (!state.progress.complete) {
      title = "Finish your plan";
      next = "Answer the remaining questions and HelloMaal drafts your will for you to check.";
      action = <Link className="es-btn" to={WIZARD_PATH} search={{ step: nextStep ? SECTION_START[nextStep] : "hub" }}>Continue</Link>;
    } else {
      title = "Your draft will is ready to send";
      next = "Check your draft, give consent and send it to our licensed will provider for review.";
      action = (
        <>
          <Link className="es-btn" to={WIZARD_PATH} search={{ step: "consent" }}>Send to our will provider</Link>
          <Link className="es-btn es-btn-outline" to={WIZARD_PATH} search={{ step: "ready" }}>Preview draft</Link>
        </>
      );
    }
  } else {
    title = s.title;
    next = s.next;
    if (s.status === "changes_requested") {
      action = (
        <>
          <Link className="es-btn" to={WIZARD_PATH} search={{ step: "hub" }}>Update answers</Link>
          {state.canSubmit && <Link className="es-btn es-btn-outline" to={WIZARD_PATH} search={{ step: "consent" }}>Send again</Link>}
        </>
      );
    } else if (s.status === "ready_to_sign") {
      action = <button type="button" className="es-btn" onClick={() => setUploading(true)}><Upload aria-hidden /> Upload signed copy</button>;
    }
  }

  return (
    <section className="es-card" aria-labelledby="es-status-title">
      <div className="es-card-head">
        <p className="es-label">Your will</p>
        {s && <span className="es-actions es-small es-muted">Ref {s.reference}{s.sandbox ? " · test mode" : ""}</span>}
      </div>
      <div className="es-card-body">
        <Timeline steps={s ? s.timeline : DRAFT_TIMELINE} />
        <h2 id="es-status-title" className="es-h2">{title}</h2>
        <p className="es-p es-muted">{next}</p>
        {s?.note && <p className="es-note"><strong>Note from our will provider:</strong> {s.note}</p>}
        {!compact && s?.status === "ready_to_sign" && (
          <div>
            <p className="es-h3" style={{ marginBottom: 8 }}>How to sign</p>
            <ol className="es-steps">{state.signing.steps.map((t) => <li key={t}>{t}</li>)}</ol>
            <p className="es-hint" style={{ marginTop: 10 }}>{state.signing.stateNote}</p>
          </div>
        )}
        {action && <div className="es-actions">{action}</div>}
      </div>
      <SignedUploadDialog open={uploading} onClose={() => setUploading(false)} />
    </section>
  );
}
