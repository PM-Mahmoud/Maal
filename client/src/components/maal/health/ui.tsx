// Financial health shared parts (Figma page 26): icons, chips, money
// masking, the step card and its ⋯ menu, the modal shell and the toaster.
// Pop-ups carry "mh" so tokens resolve and use bg/elevated.
import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  CalendarDays, ChartLine, ChartPie, ChevronRight, CircleUserRound, Gauge, GraduationCap, HandCoins, Hourglass, MoreVertical, PiggyBank,
  RotateCcw, Scale, ScrollText, SlidersHorizontal, Sparkles, Sprout, TrendingUp, Umbrella, X, type LucideIcon,
} from "lucide-react";
import type { RecommendationAction } from "@/lib/recommendation-actions.functions";
import { dueLabel, dueSoon, effortLabel, impactLabel } from "./api";
import { Notices } from "@/components/maal/app/Notice";

export const FH_TOASTER = "fh";

/** Notices for this page, top right (app/Notice.tsx). */
export function HealthToaster() {
  return <Notices id={FH_TOASTER} />;
}

/** The finance term for each part, shown once, on the part's own page. */
export const PART_TERMS: Record<string, string> = {
  savings: "liquidity", debt: "debt-to-income", super: "super adequacy", wealth: "wealth accumulation", protection: "risk protection",
};
export const PART_ICONS: Record<string, LucideIcon> = {
  savings: PiggyBank, debt: Scale, super: Sprout, wealth: ChartLine, protection: Umbrella, about: CircleUserRound,
};

const CATEGORY: Record<string, { label: string; icon: LucideIcon }> = {
  savings: { label: "Savings", icon: PiggyBank },
  debt: { label: "Debt", icon: HandCoins },
  super: { label: "Super", icon: Sprout },
  wealth: { label: "Wealth", icon: TrendingUp },
  protection: { label: "Protection", icon: Umbrella },
  investments: { label: "Investments", icon: ChartPie },
  estate: { label: "Estate", icon: ScrollText },
  profile: { label: "Profile", icon: CircleUserRound },
};
export function categoryOf(step: Pick<RecommendationAction, "category" | "source_key">) {
  if (step.source_key === "step:hecs-plan") return { label: "Debt", icon: GraduationCap };
  return CATEGORY[step.category] ?? { label: step.category.replace(/[_-]+/g, " "), icon: Sparkles };
}

/** Wraps dollar figures so privacy mode hides them. */
export function maskMoney(text: string) {
  return text.split(/(−?\$[\d,]+(?:\.\d+)?)/).map((part, i) => (i % 2 ? <span key={i} className="mh-amount">{part}</span> : part));
}
export const money = (n: number) => `$${Math.round(n).toLocaleString("en-AU")}`;

/** The step's two or three strongest signals as chips (Figma 325:31). */
export function StepChips({ step, compact }: { step: RecommendationAction; compact?: boolean }) {
  const due = dueSoon(step.due) ? dueLabel(step.due) : null;
  return (
    <ul className="fh-chips" aria-label="About this step">
      {step.lift ? <li className="fh-chip fh-chip--lift"><Gauge aria-hidden />Up to +{step.lift} {step.lift === 1 ? "point" : "points"}</li> : null}
      {!compact && <li className="fh-chip"><TrendingUp aria-hidden />{impactLabel(step)}</li>}
      {due ? <li className="fh-chip"><CalendarDays aria-hidden />Due {due}</li>
        : !compact && <li className="fh-chip"><Hourglass aria-hidden />{effortLabel(step)}</li>}
    </ul>
  );
}

export type StepMenuAction = "ask" | "personalise" | "restore";

export function StepMenu({ step, onAction, className = "fh-dots" }: { step: RecommendationAction; onAction: (a: StepMenuAction) => void; className?: string }) {
  const closed = step.status === "completed" || step.status === "dismissed";
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className={className} aria-label={`Options for ${step.title}`}><MoreVertical aria-hidden /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="mh fh-menu" align="end" sideOffset={6} collisionPadding={12}>
          <DropdownMenu.Item className="fh-mitem" onSelect={() => onAction("ask")}><Sparkles aria-hidden />Open in HelloMaal AI</DropdownMenu.Item>
          {!closed && <DropdownMenu.Item className="fh-mitem" onSelect={() => onAction("personalise")}><SlidersHorizontal aria-hidden />Personalise details</DropdownMenu.Item>}
          {closed && <DropdownMenu.Item className="fh-mitem" onSelect={() => onAction("restore")}><RotateCcw aria-hidden />Move back to To do</DropdownMenu.Item>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * One step (Figma Home step row 112:2120, card 01 with the top-step border).
 * `onOpen` opens the step panel; `onStart` marks it in progress and opens it.
 */
export function StepCard({ step, index, top, onOpen, onStart, onMenu, compactChips, quiet }: {
  step: RecommendationAction; index?: number; top?: boolean; onOpen: () => void; onStart: () => void; onMenu: (a: StepMenuAction) => void; compactChips?: boolean;
  /** Another button on the page comes first. */
  quiet?: boolean;
}) {
  const cat = categoryOf(step);
  const Icon = cat.icon;
  const cta = step.status === "pending" ? (top ? "Start this step" : "Start")
    : step.status === "in_progress" ? "Continue" : "View";
  const doneLine = step.status === "completed" ? `Done ${new Date(step.implemented_at ?? step.updated_at ?? "").toLocaleDateString("en-AU", { day: "numeric", month: "short" })}`
    : step.status === "dismissed" ? (step.dismiss_reason === "not_applicable" ? "Doesn’t apply to you" : "Dismissed") : null;
  return (
    <li className="fh-step">
      {index != null && <span className="fh-step-num" aria-hidden>{String(index + 1).padStart(2, "0")}</span>}
      <article className="fh-step-card" data-top={top ? "" : undefined} aria-labelledby={`fh-step-${step.id}`}>
        <div className="fh-step-head">
          <button type="button" className="fh-step-cat" onClick={onOpen}><Icon aria-hidden strokeWidth={1.75} />{cat.label}<ChevronRight aria-hidden /></button>
          {top && step.status !== "in_progress" && <span className="fh-top-pill"><Sparkles aria-hidden />Top step</span>}
          {step.status === "in_progress" && <span className="fh-chip fh-chip--quiet">In progress</span>}
          <StepMenu step={step} onAction={onMenu} />
        </div>
        <div className="fh-step-body">
          <h3 id={`fh-step-${step.id}`}><button type="button" className="fh-step-title" onClick={onOpen}>{step.title}</button></h3>
          {step.description && <p>{maskMoney(step.description)}</p>}
          <div className="fh-step-foot">
            {doneLine ? <p className="fh-done-line">{doneLine}</p> : <StepChips step={step} compact={compactChips} />}
            <button type="button" className={`hp-btn${top && !quiet && step.status === "pending" ? " hp-btn--ink" : ""} fh-step-cta`}
              onClick={step.status === "pending" ? onStart : onOpen}>{cta}</button>
          </div>
        </div>
      </article>
    </li>
  );
}

/** Centred modal (full-screen sheet on phones). */
export function FhDialog({ open, onOpenChange, title, sub, children, footer, size = "md", labelledTitle = true }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; sub?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: "sm" | "md"; labelledTitle?: boolean;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fh-scrim" />
        <Dialog.Content className="mh fh-dialog" data-size={size} aria-describedby={undefined}>
          <Dialog.Close className="fh-x" aria-label="Close"><X aria-hidden /></Dialog.Close>
          <div className="fh-dbody">
            <Dialog.Title className={labelledTitle ? "fh-dtitle" : "sr-only"}>{title}</Dialog.Title>
            {sub && <p className="fh-dsub">{sub}</p>}
            {children}
          </div>
          {footer && <div className="fh-dfoot">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Segmented bar for a part score (Figma Score factors tiles: four segments). */
export function SegBar({ value, label }: { value: number; label?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className="fh-seg" role="img" aria-label={label ?? `${v} out of 100`}>
      {[0, 1, 2, 3].map((i) => {
        const fill = Math.max(0, Math.min(1, (v - i * 25) / 25));
        return <i key={i}><b style={{ width: `${fill * 100}%` }} /></i>;
      })}
    </span>
  );
}

export function CloseIcon() { return <X aria-hidden />; }
