import { createFileRoute } from "@tanstack/react-router";
import { PersonalisePage } from "@/components/maal/ai/Personalise";

// Full screen (no sidebar): AppShell renders this route bare.
export const Route = createFileRoute("/_authenticated/app/advisor/personalise")({
  component: PersonalisePage,
});
