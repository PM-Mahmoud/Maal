import type { KeyboardEvent } from "react";
import { aud } from "@/components/maal/home/format";
import type { Goal, GoalContext, OwnerNames } from "./api";
import { goalIcon, monthlyText, OwnerTag, sourceText, StatusChip, statusInfo } from "./meta";
import { GoalReached } from "./GoalReached";
import { GoalMenu, type MenuAction } from "./ui";

/**
 * Goal card (Figma 265:593 grid, reached 282:4039): icon, name, owner, saved
 * of target, bar, status + date + %, source + monthly amount. The whole card
 * opens the detail drawer; the ⋯ menu holds the actions.
 */
export function GoalCard({ goal, ctx, names, today, onOpen, onAction, onArchive, onNewTarget, celebrate, onCelebrated }: {
  goal: Goal; ctx: GoalContext | null; names: OwnerNames; today: Date;
  onOpen: () => void; onAction: (a: MenuAction) => void; onArchive: () => void; onNewTarget: () => void;
  celebrate: boolean; onCelebrated: () => void;
}) {
  const Icon = goalIcon(goal.category);
  const status = statusInfo(goal, today);
  const src = sourceText(goal, ctx);
  const SrcIcon = src.icon;
  const pct = Math.max(0, Math.min(100, goal.progress_pct || 0));
  const payoff = goal.source_type === "debts" || goal.source_ref?.startsWith("debt:");
  const key = (e: KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) onOpen(); };

  return (
    <li className="mh-card gl-card" data-archived={goal.archived ? "" : undefined}>
      <div className="gl-card-hit" role="button" tabIndex={0} aria-label={`Open ${goal.name}`} onClick={onOpen} onKeyDown={key} />
      <div className="gl-card-top">
        <span className="gl-tile" aria-hidden><Icon aria-hidden /></span>
        <div className="gl-card-name">
          <h3>{goal.name}</h3>
          <OwnerTag owner={goal.owner} names={names} />
        </div>
        <GoalMenu label={goal.name} onAction={onAction} reached={goal.reached} archived={goal.archived}
          canForecast={goal.show_in_forecast && !!goal.target_date} />
      </div>
      <p className="gl-card-amt">
        <span className="gl-num-m mh-amount">{aud(goal.current_amount)}</span>
        <span className="gl-of">of <span className="mh-amount">{aud(goal.target_amount)}</span>{payoff ? " repaid" : ""}</span>
      </p>
      <div className="gl-bar" data-reached={status.key === "reached" ? "" : undefined} role="progressbar" aria-label={`${goal.name} progress`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
      <div className="gl-card-status">
        <StatusChip status={status} />
        <span className="gl-when">{status.when}</span>
        <span className="gl-pct">{pct}%</span>
      </div>
      <div className="gl-card-foot">
        <span className="gl-src"><SrcIcon aria-hidden />{src.text}</span>
        <span className="gl-monthly" data-quiet={goal.monthly_amount ? undefined : ""}>{monthlyText(goal)}</span>
      </div>
      {goal.reached && !goal.archived && (
        <div className="gl-card-actions">
          <button type="button" className="hp-btn" onClick={onArchive}>Archive</button>
          <button type="button" className="hp-btn hp-btn--ink" onClick={onNewTarget}>Set a new target</button>
        </div>
      )}
      {celebrate && <GoalReached goal={goal} onDone={onCelebrated} />}
    </li>
  );
}
