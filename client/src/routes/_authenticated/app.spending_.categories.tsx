import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CategoriesPage, type CategoriesSearch } from "@/components/maal/spending/categories/CategoriesPage";

// Spending › Categories (Stage 3, Figma 137:639), with ?view=settings for
// Settings & rules (146:5848) and ?rule=1 for its Create rule dialog (146:6390).
// ?month=YYYY-MM picks a month; ?cat=<group> opens that category's drawer;
// ?panel=manage opens Manage categories.
export const Route = createFileRoute("/_authenticated/app/spending_/categories")({
  validateSearch: (s: Record<string, unknown>): CategoriesSearch => ({
    view: s.view === "settings" ? "settings" : undefined,
    rule: s.rule === 1 || s.rule === "1" ? 1 : undefined,
    month: typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month) ? s.month : undefined,
    cat: typeof s.cat === "string" && s.cat.length > 0 && s.cat.length <= 60 ? s.cat : undefined,
    panel: s.panel === "manage" ? "manage" : undefined,
  }),
  component: CategoriesRoute,
});

function CategoriesRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <CategoriesPage search={search}
      setSearch={(patch) => navigate({ search: (prev: CategoriesSearch) => ({ ...prev, ...patch }) })} />
  );
}
