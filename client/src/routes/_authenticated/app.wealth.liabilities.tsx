import { createFileRoute, redirect } from "@tanstack/react-router";

// The old per-type wealth page is retired: every account now lives on
// Home › Accounts with its own account page (Figma page 22).
export const Route = createFileRoute("/_authenticated/app/wealth/liabilities")({
  beforeLoad: () => { throw redirect({ to: "/app", search: { tab: "accounts" }, replace: true }); },
});
