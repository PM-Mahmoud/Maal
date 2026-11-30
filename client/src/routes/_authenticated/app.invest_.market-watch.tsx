import { createFileRoute } from "@tanstack/react-router";
import { MarketWatchPage } from "@/components/maal/market-watch/MarketWatchPage";

// Invest › Market watch (redesign session 3, HEL-146/148/149) at
// /app/invest/market-watch. `invest_` opts out of nesting under /app/invest.
export const Route = createFileRoute("/_authenticated/app/invest_/market-watch")({ component: MarketWatchPage });
