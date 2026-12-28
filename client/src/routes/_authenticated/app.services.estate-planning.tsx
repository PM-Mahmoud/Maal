import { createFileRoute } from "@tanstack/react-router";
import { EstatePage } from "@/components/maal/estate/EstatePage";
import { DASH_TABS, type DashTab } from "@/components/maal/estate/search";

// Estate planning (Figma page 31, 431:6237): overview with plans until the will
// is created, then the will dashboard (Overview / Summary / People / Documents).
// The will builder lives at /app/services/estate-planning/plan.
type Search = { tab?: DashTab };

export const Route = createFileRoute("/_authenticated/app/services/estate-planning")({
  validateSearch: (search: Record<string, unknown>): Search =>
    DASH_TABS.some((t) => t.key === search.tab) ? { tab: search.tab as DashTab } : {},
  component: EstatePlanning,
});

function EstatePlanning() {
  const { tab } = Route.useSearch();
  return <EstatePage tab={tab ?? "overview"} />;
}
