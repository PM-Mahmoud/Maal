import { createFileRoute } from "@tanstack/react-router";
import { AiPage } from "@/components/maal/ai/AiPage";

export const Route = createFileRoute("/_authenticated/app/advisor/$threadId")({
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  return <AiPage threadId={threadId} isNew={false} />;
}
