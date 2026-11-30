import { createFileRoute } from "@tanstack/react-router";
import { EquityPage } from "@/components/maal/equity/EquityPage";

// Equity › Overview (redesign session 3, HEL-153..156) at /app/equity.
// The Portfolio tab is app.equity_.portfolio.tsx (non-nested, same page component).
export const Route = createFileRoute("/_authenticated/app/equity")({ component: Equity });

function Equity() {
  return <EquityPage tab="overview" />;
}
