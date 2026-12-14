import { createFileRoute } from "@tanstack/react-router";
import { HomeDashboard, type HomeTab } from "@/components/maal/home/HomeDashboard";
import { MembershipGate } from "@/components/maal/app/MembershipGate";

export const Route = createFileRoute("/_authenticated/app/")({
  // Home tabs (Figma page 19): Overview (default), Accounts, Ask.
  validateSearch: (search: Record<string, unknown>): { tab?: HomeTab } => ({
    tab: search.tab === "accounts" || search.tab === "ask" ? search.tab : undefined,
  }),
  component: HomePage,
});

function HomePage() {
  const { tab } = Route.useSearch();
  return (
    // Trial banner + paywall over Home once the trial ends (onboarding v2).
    <MembershipGate>
      <HomeDashboard tab={tab ?? "overview"} />
    </MembershipGate>
  );
}
