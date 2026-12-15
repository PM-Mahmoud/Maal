import { Link, useNavigate } from "@tanstack/react-router";
import { useGoalsData } from "./api";
import { useGoalActions } from "./actions";
import { GoalFullPage } from "./GoalDetail";
import { GoalsRoot } from "./GoalsPage";

/** /app/goals/:goalId — the full-page goal detail (Figma 276:869). */
export function GoalPage({ goalId }: { goalId: string }) {
  const data = useGoalsData();
  const navigate = useNavigate();
  const actions = useGoalActions(data, { onGone: () => navigate({ to: "/app/goals" }) });
  const goal = (data.goals ?? []).find((g) => g.id === goalId && !actions.hidden.has(g.id)) ?? null;

  return (
    <GoalsRoot title={goal ? goal.name : "Goal"}>
      {data.error && !data.goals ? (
        <div className="mh-card gl-pad"><p className="gl-muted">This goal couldn’t load. <button type="button" className="hp-link hp-link--u" onClick={() => void data.reload()}>Try again</button></p></div>
      ) : !data.goals ? (
        <div className="mh-card gl-skel" aria-busy="true" aria-label="Loading your goal" />
      ) : !goal ? (
        <div className="mh-card gl-pad">
          <h2 className="gl-h3">We couldn’t find that goal</h2>
          <p className="gl-muted">It may have been deleted. <Link to="/app/goals" className="hp-link hp-link--u">Back to Goals</Link></p>
        </div>
      ) : (
        <GoalFullPage goal={goal} data={data} onAction={(g, a) => actions.handle(g, a)} />
      )}
      {actions.dialogs}
    </GoalsRoot>
  );
}
