import { createFileRoute, redirect } from "@tanstack/react-router";

// The old "Portfolio plan" tab (suggested ETF allocations) is retired: the
// signed-off Investments page (Figma page 23) has three tabs, and HelloMaal
// does not recommend products.
export const Route = createFileRoute("/_authenticated/app/portfolio-plan")({
  beforeLoad: () => { throw redirect({ to: "/app/invest", replace: true }); },
});
