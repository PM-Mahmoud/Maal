import { createFileRoute } from "@tanstack/react-router";
import { SoonServicePage } from "@/components/maal/services/SoonServicePage";

// Services → Tax, Coming soon (Figma 418:32, signed off 9 Dec 2026). The old
// myTax guide page was retired at code handoff (Mahmoud, 8 Dec).
export const Route = createFileRoute("/_authenticated/app/services/tax")({ component: Tax });

function Tax() {
  return <SoonServicePage service="tax" />;
}
