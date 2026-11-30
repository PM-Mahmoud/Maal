import { createFileRoute } from "@tanstack/react-router";
import { InvestOverview } from "@/components/maal/invest/InvestOverview";

// Invest overview (redesign session 3, HEL-142). Owned by the Invest part.
export const Route = createFileRoute("/_authenticated/app/invest")({ component: InvestOverview });
