import { createFileRoute, redirect } from "@tanstack/react-router";
import { searchSchema, optEnum, optScalar } from "@/lib/search-params";
import { HealthPage } from "@/components/maal/health/HealthPage";

// Financial health (Stage 3, Figma page 26). ?part=<savings|debt|super|
// wealth|protection> opens Score factors; ?view=steps the full Action plan
// with ?tab=; ?step=<id> opens a step's panel. ?part=about is About you;
// ?edit=<section> opens that section's answers and ?edit=all the guided
// questions. ?view=profile, the page these answers used to have, goes to the score.
const PARTS = ["savings", "debt", "super", "wealth", "protection", "about"] as const;
const SECTIONS = ["dependants", "income_tax", "cash_spending", "super_savings", "debt_credit", "insurance", "estate", "risk"] as const;
const validateSearch = searchSchema({
  view: optEnum(["steps", "profile"] as const),
  part: optEnum(PARTS),
  tab: optEnum(["todo", "progress", "done", "dismissed"] as const),
  step: optScalar(),
  edit: optEnum([...SECTIONS, "all"] as const),
});

export const Route = createFileRoute("/_authenticated/app/financial-health")({
  component: FinancialHealth,
  validateSearch,
  beforeLoad: ({ search }) => {
    if (search.view === "profile") throw redirect({ to: "/app/financial-health", search: search.edit ? { edit: search.edit } : {}, replace: true });
  },
});

function FinancialHealth() {
  const { view, part, tab, step, edit } = Route.useSearch();
  const id = typeof step === "number" || (typeof step === "string" && /^\d{1,18}$/.test(step)) ? String(step) : undefined;
  return <HealthPage view={view === "steps" ? "steps" : "overview"} part={view ? undefined : part} tab={tab ?? "todo"} stepId={id} edit={edit} />;
}
