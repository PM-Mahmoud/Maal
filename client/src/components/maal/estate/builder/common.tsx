import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { STEPS, type Screen } from "../../../../../../shared/estate-will.mjs";

export const PARTS: Partial<Record<Screen, string>> = { relatives: "Surviving relatives", shares: "Shares", bequest: "Bequest" };

/** One builder screen: eyebrow, Lora title, lead, body, Back / Continue. */
export function StepCard({ screen, title, lead, children, onBack, onNext, nextLabel = "Continue", nextDisabled, nextIcon }: {
  screen: Screen; title: string; lead?: ReactNode; children: ReactNode; onBack: () => void; onNext: () => void;
  nextLabel?: string; nextDisabled?: boolean; nextIcon?: boolean;
}) {
  const st = STEPS.find((s) => s.key === screen || s.parts?.includes(screen)) || STEPS[0];
  return (
    <section className="mp-card ep-card" aria-labelledby={`ep-${screen}-title`}>
      <p className="ep-eyebrow">Step {st.n} · {st.label}{PARTS[screen] ? ` · ${PARTS[screen]}` : ""}</p>
      <h2 id={`ep-${screen}-title`} className="ep-h2">{title}</h2>
      {lead && <p className="ep-lead">{lead}</p>}
      <div className="ep-stack ep-stack--lg" style={{ marginTop: 24 }}>{children}</div>
      <div className="ep-actions" style={{ marginTop: 28 }}>
        <button type="button" className="ep-btn ep-btn--ghost" onClick={onBack}>Back</button>
        <button type="button" className="ep-btn ep-btn--primary" onClick={onNext} disabled={nextDisabled}>{nextLabel}{nextIcon && <ArrowRight aria-hidden />}</button>
      </div>
    </section>
  );
}

export function Sec({ title, count, none, children, action }: { title: string; count?: string; none?: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="ep-sec">
      <div className="ep-sec-head">
        <h3 className="ep-h4">{title}</h3>
        {count !== undefined && <span className="ep-sec-count" data-none={none || undefined}>{count}</span>}
        {action}
      </div>
      {children}
    </div>
  );
}

/** Percentage input, stored as basis points. */
export function PctInput({ label, bps, onChange }: { label: string; bps: number; onChange: (bps: number) => void }) {
  const shown = bps ? String(Math.round(bps) / 100) : "";
  return (
    <div className="ep-input ep-input--pct">
      <input aria-label={label} inputMode="decimal" value={shown} placeholder="0"
        onChange={(e) => {
          const n = Number(e.target.value.replace(/[^\d.]/g, ""));
          onChange(Number.isFinite(n) ? Math.max(0, Math.min(10000, Math.round(n * 100))) : 0);
        }} />
      <span className="ep-affix">%</span>
    </div>
  );
}

/** Allocation bar; widths in basis points. */
export function AllocBar({ parts, free, room, label }: { parts: number[]; free?: number; room?: number; label: string }) {
  return (
    <div className="ep-bar" role="img" aria-label={label}>
      {parts.filter((b) => b > 0).map((b, i) => <span key={i} style={{ width: `${b / 100}%` }} />)}
      {!!room && room > 0 && <span className="ep-bar-room" style={{ width: `${room / 100}%` }} />}
      {!!free && free > 0 && <span className="ep-bar-free" style={{ width: `${free / 100}%` }} />}
    </div>
  );
}

export function PaidFirst() {
  return (
    <section className="mp-card ep-card" aria-labelledby="ep-paid">
      <h2 id="ep-paid" className="ep-h3">What’s paid first</h2>
      <ol className="ep-numbered">
        {[
          ["Funeral and burial costs", ""],
          ["Debts", "Including any unpaid mahr"],
          ["Your bequest", "Up to one third of what’s left"],
          ["Fixed shares for your heirs", "Faraid, then any remainder"],
        ].map(([t, s], i) => (
          <li key={t}><span className="ep-n">{i + 1}</span><span>{t}{s && <small>{s}</small>}</span></li>
        ))}
      </ol>
    </section>
  );
}

export { ArrowRight };
