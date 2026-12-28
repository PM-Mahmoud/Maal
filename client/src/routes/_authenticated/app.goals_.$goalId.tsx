import { createFileRoute } from "@tanstack/react-router";
import { GoalPage } from "@/components/maal/goals/GoalPage";

// Full-page goal detail (Stage 3, Figma 276:869), from a goal's "Open full page".
export const Route = createFileRoute("/_authenticated/app/goals_/$goalId")({ component: Goal });

function Goal() {
  const { goalId } = Route.useParams();
  return <GoalPage goalId={goalId} />;
}
