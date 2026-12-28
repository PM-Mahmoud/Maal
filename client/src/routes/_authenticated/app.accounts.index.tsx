import { createFileRoute, redirect } from "@tanstack/react-router";

// Accounts lives on Home › Accounts (Figma page 22, by type).
export const Route = createFileRoute("/_authenticated/app/accounts/")({
  beforeLoad: () => { throw redirect({ to: "/app", search: { tab: "accounts" }, replace: true }); },
});
