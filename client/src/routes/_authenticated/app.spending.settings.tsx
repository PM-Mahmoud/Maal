import { createFileRoute, redirect } from "@tanstack/react-router";

// Old Spending settings drawer (retired in the Stage 3 Spending rebuild): its
// category toggles and rules now live on Categories › Settings & rules
// (Figma 146:5848) and the budget options on the Budget tab's ⋯ menu.
export const Route = createFileRoute("/_authenticated/app/spending/settings")({
  beforeLoad: ({ search }) => {
    const panel = (search as Record<string, unknown>).panel;
    if (panel === "budget") throw redirect({ to: "/app/spending/budget", replace: true });
    throw redirect({ to: "/app/spending/categories", search: { view: "settings" }, replace: true });
  },
});
