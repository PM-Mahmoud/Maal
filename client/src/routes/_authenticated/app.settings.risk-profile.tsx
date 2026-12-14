import { createFileRoute, redirect } from "@tanstack/react-router";

// Risk profile now lives in Settings → Financial profile (Figma page 20).
export const Route = createFileRoute("/_authenticated/app/settings/risk-profile")({
  beforeLoad: () => { throw redirect({ to: "/app/settings/financial-profile", search: { section: "risk" }, replace: true }); },
});
