import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { BudgetPage, type BudgetSearch } from "@/components/maal/spending/budget/BudgetPage";

// Spending › Budget (Stage 3, Figma 168:10135 set, 170:10502 none yet,
// 170:10816 / 170:10886 set-up flow). ?setup=1 opens the set-up flow (step 2
// with &step=2), ?ai=1 the HelloMaal AI budget builder, ?month=YYYY-MM picks
// an earlier month.
export const Route = createFileRoute("/_authenticated/app/spending_/budget")({
  validateSearch: (s: Record<string, unknown>): BudgetSearch => ({
    setup: s.setup === 1 || s.setup === "1" ? 1 : undefined,
    step: s.step === 2 || s.step === "2" ? 2 : undefined,
    ai: s.ai === 1 || s.ai === "1" ? 1 : undefined,
    cat: typeof s.cat === "string" && s.cat ? s.cat : undefined,
    month: typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month) ? s.month : undefined,
  }),
  component: BudgetRoute,
});

function BudgetRoute() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <BudgetPage search={search}
      setSearch={(patch) => navigate({ search: (prev: BudgetSearch) => ({ ...prev, ...patch }) })} />
  );
}
