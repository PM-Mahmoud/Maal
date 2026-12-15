import { createFileRoute, redirect } from "@tanstack/react-router";

// The Action plan page is now part of Financial health (Stage 3, Figma page
// 26). Old links open its full list of steps.
export const Route = createFileRoute("/_authenticated/app/action-plan")({
  beforeLoad: () => { throw redirect({ to: "/app/financial-health", search: { view: "steps" }, replace: true }); },
});
