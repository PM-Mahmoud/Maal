import { createFileRoute, redirect } from "@tanstack/react-router";

// The risk profile is part of the Financial profile in Financial health.
export const Route = createFileRoute("/_authenticated/app/settings/risk-profile")({
  beforeLoad: () => { throw redirect({ to: "/app/financial-health", search: { view: "profile", edit: "risk" }, replace: true }); },
});
