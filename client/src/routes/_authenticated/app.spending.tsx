import { createFileRoute, Outlet } from "@tanstack/react-router";
import { SpendingOverview } from "@/components/maal/spending/overview/SpendingOverview";

// Spending › Overview (Stage 3, Figma 137:31). The /app/spending/settings child
// only redirects (see app.spending.settings.tsx).
export const Route = createFileRoute("/_authenticated/app/spending")({ component: Spending });

function Spending() {
  return (
    <>
      <SpendingOverview />
      <Outlet />
    </>
  );
}
