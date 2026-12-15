import { createFileRoute } from "@tanstack/react-router";
import { HoldingsPage, type HoldingsSearch } from "@/components/maal/invest/HoldingsPage";

const TYPES = ["etf", "stock", "crypto", "managed_fund", "other"] as const;

// Investments › Holdings (Stage 3, Figma 173:19777). ?type= narrows the table
// to one asset class (linked from the Overview allocation list).
export const Route = createFileRoute("/_authenticated/app/invest_/holdings")({
  validateSearch: (s: Record<string, unknown>): HoldingsSearch =>
    (TYPES as readonly string[]).includes(String(s.type)) ? { type: s.type as HoldingsSearch["type"] } : {},
  component: HoldingsRoute,
});

function HoldingsRoute() {
  return <HoldingsPage search={Route.useSearch()} />;
}
