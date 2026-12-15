import { createFileRoute } from "@tanstack/react-router";
import { InvestOverview } from "@/components/maal/invest/InvestOverview";

// Investments › Overview (Stage 3, Figma page 23 172:12501).
export const Route = createFileRoute("/_authenticated/app/invest")({ component: InvestOverview });
