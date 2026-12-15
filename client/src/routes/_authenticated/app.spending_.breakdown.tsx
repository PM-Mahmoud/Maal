import { createFileRoute, redirect } from "@tanstack/react-router";

// Old "Breakdown & budget" tab (retired in the Stage 3 Spending rebuild): the
// breakdown is now Categories (Figma 137:639) and the budget its own tab
// (Figma 168:10135). Old links keep working.
export const Route = createFileRoute("/_authenticated/app/spending_/breakdown")({
  beforeLoad: ({ search }) => {
    const s = search as Record<string, unknown>;
    if (s.tab === "budget" || s.panel === "edit" || s.panel === "ai") {
      throw redirect({ to: "/app/spending/budget", search: s.panel === "edit" ? { setup: 1 } : s.panel === "ai" ? { ai: 1 } : {}, replace: true });
    }
    const month = typeof s.month === "string" && /^\d{4}-\d{2}$/.test(s.month) ? s.month : undefined;
    const cat = typeof s.cat === "string" && s.cat.length <= 60 ? s.cat : undefined;
    throw redirect({ to: "/app/spending/categories", search: { month, cat }, replace: true });
  },
});
