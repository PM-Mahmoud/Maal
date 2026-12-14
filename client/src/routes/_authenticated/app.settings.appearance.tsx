import { createFileRoute, redirect } from "@tanstack/react-router";

// Appearance lives in the Settings menu (gear → Preferences → Appearance,
// Figma page 33 491:2376). Old links land on Settings.
export const Route = createFileRoute("/_authenticated/app/settings/appearance")({
  beforeLoad: () => { throw redirect({ to: "/app/settings/profile", replace: true }); },
});
