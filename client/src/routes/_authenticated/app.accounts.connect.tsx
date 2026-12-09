import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { searchSchema as makeSearchSchema, optEnum } from "@/lib/search-params";
import { ConnectAccountsFlow, type ConnectResult } from "@/components/maal/connect/ConnectAccountsFlow";

// /app/accounts/connect — in-app "Add account". Bank connections are coming
// soon, so this page says so and opens the manual account flow. Link here from
// anywhere: <Link to="/app/accounts/connect" />, or ?start=manual to open
// straight on manual accounts and assets.
// Closing or finishing returns to the dashboard.

const searchSchema = makeSearchSchema({
  start: optEnum(["choose", "manual"]),
});

export const Route = createFileRoute("/_authenticated/app/accounts/connect")({
  component: ConnectAccountsPage,
  validateSearch: searchSchema,
});

function ConnectAccountsPage() {
  const navigate = useNavigate();
  const { start } = Route.useSearch();

  const done = (result: ConnectResult) => {
    toast.success("Success", { description: "Your asset was created." });
    navigate({ to: "/app" });
  };

  return (
    <div style={{ minHeight: "60vh" }}>
      <ConnectAccountsFlow
        mode="app"
        initialStep={start === "manual" ? "manual" : "intro"}
        onDone={done}
        onClose={() => navigate({ to: "/app" })}
      />
    </div>
  );
}
