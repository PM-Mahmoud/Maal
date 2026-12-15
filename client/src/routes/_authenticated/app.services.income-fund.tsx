import { createFileRoute } from "@tanstack/react-router";
import { IncomeFundPage } from "@/components/maal/services/IncomeFundPage";

// Services → Income fund (Figma page 30, 421:30, signed off 9 Dec 2026).
export const Route = createFileRoute("/_authenticated/app/services/income-fund")({ component: IncomeFundPage });
