import { createFileRoute, redirect } from "@tanstack/react-router";

// HEL-196: Zakat moved to Services (Coming soon). Old links land there.
export const Route = createFileRoute("/_authenticated/app/zakat")({
  beforeLoad: () => { throw redirect({ to: "/app/services/zakat" }); },
});
