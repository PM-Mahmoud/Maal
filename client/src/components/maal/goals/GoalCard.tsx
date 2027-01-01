import { Clock } from "lucide-react";
import type { Goal } from "./api";
import { goalIcon, statusInfo } from "./meta";
import { GoalReached } from "./GoalReached";
import { GoalMenu, type MenuAction } from "./ui";

/**
 * Goal card: icon, name, %, and a bar whose colour says how it is going. The
 * amounts, date, owner and actions are one tap away, in the detail drawer the
 * whole card opens. Colour alone would hide "behind" from some members, so a
 * clock sits beside the %, and the card's name for screen readers and its
 * tooltip say it in words. A goal whose account was removed says so here too,
 * since its % has stopped.
 */
export function GoalCard({ goal, today, onOpen, onAction, celebrate, onCelebrated }: {
  goal: Goal; today: Date; onOpen: () => void; onAction: (a: MenuAction) => void;
  celebrate: boolean; onCelebrated: () => void;
}) {
  const Icon = goalIcon(goal.category);
  const status = statusInfo(goal, today);
  const pct = Math.max(0, Math.min(100, goal.progress_pct || 0));

  return (
    <li className="mh-card gl-card" data-archived={goal.archived ? "" : undefined}>
      <button type="button" className="gl-card-hit" data-goal={goal.id} title={`${goal.name} · ${status.label}`} aria-label={`Open ${goal.name}, ${pct}%, ${status.label.toLowerCase()}`} onClick={onOpen} />
      <div className="gl-card-top">
        <span className="gl-tile" aria-hidden><Icon aria-hidden /></span>
        <h3>{goal.name}</h3>
        {status.key === "behind" && <Clock className="gl-card-late" aria-hidden />}
        <span className="gl-pct">{pct}%</span>
        <GoalMenu label={goal.name} onAction={onAction} reached={goal.reached} archived={goal.archived}
          canForecast={goal.show_in_forecast && !!goal.target_date} />
      </div>
      <div className="gl-bar" data-status={status.key} aria-hidden><span style={{ width: `${pct}%` }} /></div>
      {status.key === "missing" && <p className="gl-card-note">{status.label}</p>}
      {celebrate && <GoalReached goal={goal} onDone={onCelebrated} />}
    </li>
  );
}
