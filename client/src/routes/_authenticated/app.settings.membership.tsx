import { createFileRoute } from "@tanstack/react-router";
import { MembershipTab } from "@/components/maal/settings/MembershipTab";

export const Route = createFileRoute("/_authenticated/app/settings/membership")({
  head: () => ({ meta: [{ title: "Membership · Settings · HelloMaal" }] }),
  component: MembershipTab,
});
