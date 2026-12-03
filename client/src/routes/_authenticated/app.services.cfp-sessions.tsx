import { createFileRoute, redirect } from "@tanstack/react-router";

// HEL-192: CFP sessions merged into Planner sessions. Old links land there.
export const Route = createFileRoute("/_authenticated/app/services/cfp-sessions")({
  beforeLoad: () => { throw redirect({ to: "/app/services/financial-planner" }); },
});
