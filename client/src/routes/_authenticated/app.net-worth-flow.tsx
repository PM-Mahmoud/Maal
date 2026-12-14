import { createFileRoute, redirect } from "@tanstack/react-router";

// Retired with the Forecast rebuild (Figma page 24): retirement, debt payoff
// and net worth projections now live on the Forecast page and its events.
export const Route = createFileRoute("/_authenticated/app/net-worth-flow")({
  beforeLoad: () => { throw redirect({ to: "/app/forecast", replace: true }); },
});
