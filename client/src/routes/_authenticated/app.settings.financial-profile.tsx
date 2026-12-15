import { createFileRoute } from "@tanstack/react-router";
import { FinancialProfileTab } from "@/components/maal/settings/FinancialProfileTab";
import type { SectionKey } from "@/components/maal/settings/api";

const SECTIONS: SectionKey[] = ["dependants", "income_tax", "super_savings", "risk", "debt_credit", "insurance", "estate"];

export const Route = createFileRoute("/_authenticated/app/settings/financial-profile")({
  head: () => ({ meta: [{ title: "Financial profile · Settings · HelloMaal" }] }),
  // ?section=risk opens that section's drawer (old Risk profile links land here).
  validateSearch: (search: Record<string, unknown>): { section?: SectionKey } => ({
    section: SECTIONS.includes(search.section as SectionKey) ? (search.section as SectionKey) : undefined,
  }),
  component: FinancialProfilePage,
});

function FinancialProfilePage() {
  const { section } = Route.useSearch();
  return <FinancialProfileTab initialSection={section} />;
}
