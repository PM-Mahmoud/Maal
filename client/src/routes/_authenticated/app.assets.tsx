import { createFileRoute, redirect } from "@tanstack/react-router";

// The old "Net worth" portfolio page is retired: Home › Accounts (Figma page
// 22) lists every account, and Add account opens the new flow.
export const Route = createFileRoute("/_authenticated/app/assets")({
  beforeLoad: ({ search }) => {
    const add = (search as Record<string, unknown>).add;
    if (add === "asset" || add === "liability") {
      throw redirect({ to: "/app/accounts/connect", search: { start: "manual" }, replace: true });
    }
    throw redirect({ to: "/app", search: { tab: "accounts" }, replace: true });
  },
});
