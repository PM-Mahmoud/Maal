import { createFileRoute } from "@tanstack/react-router";
import { HomeDashboard } from "@/components/maal/home/HomeDashboard";

// /app/accounts/connect — deep link to "Add account" (Figma 145:4334). In-app
// links to this path open the dialog in place (AddAccountHost in the shell);
// a direct visit shows Accounts with the dialog open, and closing it lands on
// Home › Accounts. ?start=manual opens on "Add manually"; ?bankfeed= is how a trip
// to the bank ended (routes/bank-feeds.js).
export const Route = createFileRoute("/_authenticated/app/accounts/connect")({
  validateSearch: (search: Record<string, unknown>): { start?: "manual"; bankfeed?: string } => ({
    start: search.start === "manual" ? "manual" : undefined,
    bankfeed: typeof search.bankfeed === "string" ? search.bankfeed : undefined,
  }),
  component: () => <HomeDashboard tab="accounts" />,
});
