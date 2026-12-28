import { createFileRoute } from "@tanstack/react-router";
import { SecurityTab } from "@/components/maal/settings/SecurityTab";

export const Route = createFileRoute("/_authenticated/app/settings/security")({
  head: () => ({ meta: [{ title: "Privacy & Security · Settings · HelloMaal" }] }),
  component: SecurityTab,
});
