import { createFileRoute, redirect } from "@tanstack/react-router";

// The old wealth "Investments" page is retired: holdings live on
// Investments › Holdings, accounts on Home › Accounts (Figma page 22).
export const Route = createFileRoute("/_authenticated/app/wealth/investments")({
  beforeLoad: () => { throw redirect({ to: "/app/invest/holdings", replace: true }); },
});
