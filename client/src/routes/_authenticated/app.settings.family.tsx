import { createFileRoute } from "@tanstack/react-router";
import { FamilyTab } from "@/components/maal/family/FamilyTab";

export const Route = createFileRoute("/_authenticated/app/settings/family")({
  head: () => ({ meta: [{ title: "Family · Settings · HelloMaal" }] }),
  component: FamilyTab,
});
