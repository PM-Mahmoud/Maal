import { createFileRoute } from "@tanstack/react-router";
import { ReferTab } from "@/components/maal/settings/ReferTab";

export const Route = createFileRoute("/_authenticated/app/settings/refer")({
  head: () => ({ meta: [{ title: "Refer friends · Settings · HelloMaal" }] }),
  component: ReferTab,
});
