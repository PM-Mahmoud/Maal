import { createFileRoute, redirect } from "@tanstack/react-router";

const SECTIONS = ["dependants", "income_tax", "super_savings", "risk", "debt_credit", "insurance", "estate"] as const;

// The Financial profile lives in Financial health now. Old links keep the section they opened.
export const Route = createFileRoute("/_authenticated/app/settings/financial-profile")({
  beforeLoad: ({ search }) => {
    const edit = SECTIONS.find((s) => s === (search as Record<string, unknown>).section);
    throw redirect({ to: "/app/financial-health", search: { view: "profile", ...(edit ? { edit } : {}) }, replace: true });
  },
});
