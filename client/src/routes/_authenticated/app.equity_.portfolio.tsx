import { createFileRoute } from "@tanstack/react-router";
import { EmptyPage } from "@/components/maal/nav/EmptyPage";

// Scaffold (redesign session 3). Owned by the Equity part agent.
export const Route = createFileRoute("/_authenticated/app/equity_/portfolio")({ component: Page });

function Page() {
  return <EmptyPage title="Equity portfolio" />;
}
