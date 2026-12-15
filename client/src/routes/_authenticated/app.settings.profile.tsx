import { createFileRoute } from "@tanstack/react-router";
import { ProfileTab } from "@/components/maal/settings/ProfileTab";

export const Route = createFileRoute("/_authenticated/app/settings/profile")({
  head: () => ({ meta: [{ title: "Profile · Settings · HelloMaal" }] }),
  component: ProfileTab,
});
