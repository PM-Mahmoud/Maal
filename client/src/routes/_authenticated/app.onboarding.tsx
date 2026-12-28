import { createFileRoute, redirect } from "@tanstack/react-router";

// The old six-step /app/onboarding wizard is retired (Figma page 34 decision,
// 14 Dec): "Add my details" lives in Financial health now. Old links and
// bookmarks land there.
export const Route = createFileRoute("/_authenticated/app/onboarding")({
  beforeLoad: () => {
    throw redirect({ to: "/app/financial-health", search: { view: "profile" }, replace: true });
  },
});
