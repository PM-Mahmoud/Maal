import { createFileRoute } from "@tanstack/react-router";
import { HomeDashboard } from "@/components/maal/home/HomeDashboard";
import { MembershipGate } from "@/components/maal/app/MembershipGate";

// /app/accounts/connect — deep link to "Add account" (Figma 145:4334). In-app
// links to this path open the dialog in place (AddAccountHost in the shell);
// a direct visit shows Accounts with the dialog open, and closing it lands on
// Home › Accounts. ?start=manual opens on "Add manually".
export const Route = createFileRoute("/_authenticated/app/accounts/connect")({
  validateSearch: (search: Record<string, unknown>): { start?: "manual" } => ({
    start: search.start === "manual" ? "manual" : undefined,
  }),
  component: () => <MembershipGate><HomeDashboard tab="accounts" /></MembershipGate>,
});
