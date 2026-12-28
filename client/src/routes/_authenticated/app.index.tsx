import { createFileRoute } from "@tanstack/react-router";
import { HomeDashboard, type HomeTab } from "@/components/maal/home/HomeDashboard";

export const Route = createFileRoute("/_authenticated/app/")({
  // Home tabs (Figma page 19): Overview (default), Accounts, Ask. The trial
  // banner, Join pop-up and paywall come from components/maal/checkout.
  validateSearch: (search: Record<string, unknown>): { tab?: HomeTab } => ({
    tab: search.tab === "accounts" || search.tab === "ask" ? search.tab : undefined,
  }),
  component: HomePage,
});

function HomePage() {
  const { tab } = Route.useSearch();
  return <HomeDashboard tab={tab ?? "overview"} />;
}
