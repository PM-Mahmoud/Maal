import { createFileRoute } from "@tanstack/react-router";
import { searchSchema, optScalar } from "@/lib/search-params";
import { GoalsPage } from "@/components/maal/goals/GoalsPage";

// Goals (Stage 3, Figma page 25). ?goal=<id> opens a goal's drawer;
// ?new=1 opens the New goal flow (Home "Add a goal", Budget, Categories).
const validateSearch = searchSchema({
  goal: optScalar(),
  new: optScalar(),
});

export const Route = createFileRoute("/_authenticated/app/goals")({ component: Goals, validateSearch });

function Goals() {
  const { goal, new: create } = Route.useSearch();
  const id = typeof goal === "number" || (typeof goal === "string" && /^\d{1,18}$/.test(goal)) ? String(goal) : undefined;
  return <GoalsPage goalId={id} openNewGoal={create === 1 || create === "1" || create === true} />;
}
