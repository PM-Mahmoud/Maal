import { createFileRoute } from "@tanstack/react-router";
import { ForecastWizard } from "@/components/maal/forecast/Wizard";

// /app/forecast/new — "Create a forecast" wizard (redesign session 3, HEL-151).
// Full screen: the wizard draws a fixed layer above the app shell.
export const Route = createFileRoute("/_authenticated/app/forecast_/new")({ component: ForecastWizard });
