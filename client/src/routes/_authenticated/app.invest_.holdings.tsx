import { createFileRoute } from "@tanstack/react-router";
import { HoldingsPage } from "@/components/maal/invest/HoldingsPage";

// Holdings tab with Pro view and Add holding (redesign session 3,
// HEL-143/144/145). Owned by the Invest part.
export const Route = createFileRoute("/_authenticated/app/invest_/holdings")({ component: HoldingsPage });
