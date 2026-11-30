import { createFileRoute } from "@tanstack/react-router";
import { HoldingDetailPage } from "@/components/maal/market-watch/HoldingDetailPage";

// Invest › Holding detail (redesign session 3, HEL-147) at /app/invest/holding/$symbol.
// Linked from Market watch (watchlist, search, earnings) and Holdings rows.
export const Route = createFileRoute("/_authenticated/app/invest_/holding/$symbol")({ component: HoldingRoute });

function HoldingRoute() {
  const { symbol } = Route.useParams();
  return <HoldingDetailPage key={symbol} symbol={symbol} />;
}
