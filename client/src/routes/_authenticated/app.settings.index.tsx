import { createFileRoute, redirect } from "@tanstack/react-router";

// /app/settings opens the first tab (Profile).
export const Route = createFileRoute("/_authenticated/app/settings/")({
  beforeLoad: () => { throw redirect({ to: "/app/settings/profile", replace: true }); },
});
