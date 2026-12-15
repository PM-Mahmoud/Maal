import { createFileRoute, redirect } from "@tanstack/react-router";
import { AiPage } from "@/components/maal/ai/AiPage";

export const Route = createFileRoute("/_authenticated/app/advisor/")({
  // ?new=true opens a new chat on phones (desktop always shows it beside the
  // history). The old ?panel=personalise link goes to the Personalise page.
  validateSearch: (search: Record<string, unknown>): { new?: boolean } => ({
    new: search.new === true || search.new === "true" || search.new === "1" ? true : undefined,
  }),
  beforeLoad: ({ search }) => {
    if ((search as Record<string, unknown>).panel === "personalise") throw redirect({ to: "/app/advisor/personalise" });
  },
  component: AdvisorIndex,
});

function AdvisorIndex() {
  const { new: isNew } = Route.useSearch();
  return <AiPage threadId={null} isNew={!!isNew} />;
}
