import { createFileRoute, redirect } from "@tanstack/react-router";

// Delete account moved into Settings → Security (Figma page 20).
export const Route = createFileRoute("/_authenticated/app/settings/delete-account")({
  beforeLoad: () => { throw redirect({ to: "/app/settings/security", replace: true }); },
});
