import { createFileRoute } from "@tanstack/react-router";
import { EquityPage } from "@/components/maal/equity/EquityPage";

// Equity › Portfolio (redesign session 3, HEL-153/155/156) at /app/equity/portfolio.
export const Route = createFileRoute("/_authenticated/app/equity_/portfolio")({ component: Page });

function Page() {
  return <EquityPage tab="portfolio" />;
}
