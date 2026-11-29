import { createFileRoute } from "@tanstack/react-router";
import { BrokeragePage } from "@/components/maal/services/brokerage/BrokeragePage";

type BrokerageSearch = { tab?: "bundles" };

export const Route = createFileRoute("/_authenticated/app/services/brokerage")({
  validateSearch: (search: Record<string, unknown>): BrokerageSearch =>
    search.tab === "bundles" ? { tab: "bundles" } : {},
  component: BrokerageRoute,
});

function BrokerageRoute() {
  const { tab } = Route.useSearch();
  return <BrokeragePage showBundles={tab === "bundles"} />;
}
