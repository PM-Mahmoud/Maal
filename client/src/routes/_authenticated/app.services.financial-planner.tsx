import { createFileRoute } from "@tanstack/react-router";
import { SoonServicePage } from "@/components/maal/services/SoonServicePage";

// Services → Financial planning sessions, Coming soon (Figma 419:326, signed
// off 9 Dec 2026). Sidebar label "Planner sessions"; page says "Financial planning sessions".
export const Route = createFileRoute("/_authenticated/app/services/financial-planner")({ component: Planner });

function Planner() {
  return <SoonServicePage service="financial-planner" />;
}
