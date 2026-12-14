import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AdvisorWorkspace } from "@/components/maal/advisor/AdvisorWorkspace";

export const Route = createFileRoute("/_authenticated/app/advisor/")({
  // ?panel=personalise opens "Personalise your answers" (Settings → Financial profile links here).
  validateSearch: (search: Record<string, unknown>): { panel?: "personalise" } => ({
    panel: search.panel === "personalise" ? "personalise" : undefined,
  }),
  component: AdvisorIndex,
});

// Advisor workspace with no chat selected: welcome + suggested questions. The
// chat is created on the first message (no empty "New chat" rows).
function AdvisorIndex() {
  const navigate = useNavigate();
  const { panel } = Route.useSearch();
  return (
    <AdvisorWorkspace
      variant="page"
      openMemory={panel === "personalise"}
      activeId={null}
      onSelect={(id) => {
        if (id) navigate({ to: "/app/advisor/$threadId", params: { threadId: id } });
      }}
    />
  );
}
