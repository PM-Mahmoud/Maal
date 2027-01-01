import { createFileRoute, redirect } from "@tanstack/react-router";

// The risk profile is under About you in Financial health.
export const Route = createFileRoute("/_authenticated/app/settings/risk-profile")({
  beforeLoad: () => { throw redirect({ to: "/app/financial-health", search: { part: "about", edit: "risk" }, replace: true }); },
});
