import { createFileRoute, redirect } from "@tanstack/react-router";

// The old Research page is retired (launch cleanup, 15 Dec 2026). HelloMaal AI
// covers it now; this keeps old links and emails working.
export const Route = createFileRoute("/_authenticated/app/research")({
  beforeLoad: () => { throw redirect({ to: "/app/advisor", replace: true }); },
});
