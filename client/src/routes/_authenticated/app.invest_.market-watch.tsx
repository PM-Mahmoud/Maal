import { createFileRoute } from "@tanstack/react-router";
import { EmptyPage } from "@/components/maal/nav/EmptyPage";

// Scaffold (redesign session 3). Owned by the Market watch part agent.
export const Route = createFileRoute("/_authenticated/app/invest_/market-watch")({ component: Page });

function Page() {
  return <EmptyPage title="Market watch" />;
}
