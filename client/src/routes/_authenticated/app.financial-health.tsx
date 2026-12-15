import { createFileRoute } from "@tanstack/react-router";
import { searchSchema, optEnum, optScalar } from "@/lib/search-params";
import { HealthPage } from "@/components/maal/health/HealthPage";

// Financial health (Stage 3, Figma page 26). ?part=<savings|debt|super|
// wealth|protection> opens Score factors; ?view=steps the full Action plan
// with ?tab=; ?step=<id> opens a step's panel.
const PARTS = ["savings", "debt", "super", "wealth", "protection"] as const;
const validateSearch = searchSchema({
  view: optEnum(["steps"] as const),
  part: optEnum(PARTS),
  tab: optEnum(["todo", "progress", "done", "dismissed"] as const),
  step: optScalar(),
});

export const Route = createFileRoute("/_authenticated/app/financial-health")({ component: FinancialHealth, validateSearch });

function FinancialHealth() {
  const { view, part, tab, step } = Route.useSearch();
  const id = typeof step === "number" || (typeof step === "string" && /^\d{1,18}$/.test(step)) ? String(step) : undefined;
  return <HealthPage view={view === "steps" ? "steps" : "overview"} part={view === "steps" ? undefined : part} tab={tab ?? "todo"} stepId={id} />;
}
