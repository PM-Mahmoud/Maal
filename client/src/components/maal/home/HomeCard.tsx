import type { ComponentType, CSSProperties, ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Sparkles } from "lucide-react";
import { useState } from "react";
import { createThread } from "@/lib/advisor.functions";

/** Card shell: uppercase label (optionally a link with chevron), right-side actions, body. */
export function HomeCard({
  label, to, search, actions, children, className = "", bodyClassName = "mh-card-body", labelId, icon: Icon, order,
}: {
  label: ReactNode;
  to?: string;
  search?: Record<string, unknown>;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  labelId?: string;
  /** Optional lucide icon before the label (Financial health, Cash runway …). */
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean; strokeWidth?: number }>;
  /** Position in the one-column (phone) order, Figma 114:949. */
  order?: number;
}) {
  const style = order ? ({ "--o": order } as CSSProperties) : undefined;
  const lead = Icon ? <Icon className="hp-label-icon" aria-hidden strokeWidth={1.75} /> : null;
  return (
    <section className={`mh-card ${className}`} aria-labelledby={labelId} style={style}>
      <div className="mh-card-head">
        {to ? (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          <Link to={to} search={search as any} className="mh-card-label" id={labelId}>{lead}{label}<ChevronRight aria-hidden /></Link>
        ) : (
          <h2 className="mh-card-label m-0 font-normal" id={labelId}>{lead}{label}</h2>
        )}
        {actions && <div className="mh-card-actions">{actions}</div>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/**
 * The sparkle "ask about this" button. Starts a new Ask Maal thread with a
 * prepared question (auto-sent once via the maal_autosend_<id> handoff the
 * thread page already honours). Falls back to opening Ask Maal.
 */
export function AskSparkButton({ question, label }: { question: string; label: string }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (busy) return;
    setBusy(true);
    try {
      const thread = (await createThread()) as { id: string };
      try { localStorage.setItem(`maal_autosend_${thread.id}`, question); } catch { /* ignore */ }
      navigate({ to: "/app/advisor/$threadId", params: { threadId: thread.id } });
    } catch {
      navigate({ to: "/app/advisor" });
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="mh-spark-btn cursor-pointer" onClick={go} disabled={busy} aria-label={label} title={label}>
      <Sparkles aria-hidden />
    </button>
  );
}
