import type { ComponentType, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Sparkles } from "lucide-react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { openAdvisorPopup, type AiContext } from "@/components/maal/ai/api";
import { PanelSection, useInPanel } from "@/components/maal/app/SidePanel";

/** How a card reads as a line in the page panel (app/SidePanel.tsx). */
export type Fold = {
  /** Stable name: remembers whether it is open. */
  id: string;
  /** One word for the folded panel. */
  short: string;
  figure?: ReactNode;
  /** The open section shows this figure itself, so the line only shows it closed. */
  figureInBody?: boolean;
  note?: ReactNode;
  /** false for public figures, which privacy mode leaves alone. */
  privateFigure?: boolean;
  open?: boolean;
};

/**
 * One section of a page: a bold title (optionally a link with chevron), actions
 * on the right, body. Inside a page panel it draws as a folding line instead.
 */
export function HomeCard({
  label, to, search, actions, children, className = "", bodyClassName = "mh-card-body", labelId, icon: Icon, fold,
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
  fold?: Fold;
}) {
  const inPanel = useInPanel();
  if (inPanel && fold && Icon) {
    return (
      <PanelSection {...fold} title={label} icon={Icon} to={to} search={search} actions={actions}>{children}</PanelSection>
    );
  }
  const lead = Icon ? <Icon className="hp-label-icon" aria-hidden strokeWidth={1.75} /> : null;
  return (
    <section className={`mh-card ${className}`} aria-labelledby={labelId}>
      <div className="mh-card-head">
        {to ? (
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          <Link to={to} search={search as any} className="mh-card-label" id={labelId}>{lead}{label}<ChevronRight aria-hidden /></Link>
        ) : (
          <h2 className="mh-card-label m-0" id={labelId}>{lead}{label}</h2>
        )}
        {actions && <div className="mh-card-actions">{actions}</div>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/**
 * The sparkle "Ask HelloMaal about …" button on cards (Figma 379:5011). Opens
 * the HelloMaal AI drawer and asks the prepared question; with `context` the
 * chat starts with the card's figure as an insight card (379:5866).
 */
export function AskSparkButton({ question, label, context }: { question: string; label: string; context?: AiContext }) {
  return (
    <Tooltip.Provider delayDuration={300}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" className="mh-spark-btn cursor-pointer" aria-label={label}
            onClick={() => openAdvisorPopup({ question, context })}>
            <Sparkles aria-hidden />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="bottom" sideOffset={6} collisionPadding={12} className="mh ai-tip">{label}</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
