import { createFileRoute } from "@tanstack/react-router";
import { EstatePage, ESTATE_TABS, type EstateTab } from "@/components/maal/estate/EstatePage";

// Estate planning (HEL-160 to HEL-168): landing + Overview / Summary / Community / Documents tabs.
// The full-screen wizard lives at /app/services/estate-planning/plan.
type Search = { tab?: EstateTab };

export const Route = createFileRoute("/_authenticated/app/services/estate-planning")({
  validateSearch: (search: Record<string, unknown>): Search =>
    ESTATE_TABS.some((t) => t.key === search.tab) ? { tab: search.tab as EstateTab } : {},
  component: EstatePlanning,
});

function EstatePlanning() {
  const { tab } = Route.useSearch();
  return <EstatePage tab={tab ?? "overview"} />;
}
