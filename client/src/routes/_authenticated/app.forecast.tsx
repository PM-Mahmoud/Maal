import { createFileRoute } from "@tanstack/react-router";
import { searchSchema, optEnum, optString } from "@/lib/search-params";
import { ForecastPage } from "@/components/maal/forecast/ForecastPage";

// Forecast overview (redesign session 3, HEL-150 / HEL-152).
// ?scenario=<id> picks a saved scenario; ?events=1 opens "Add events or customise".
const validateSearch = searchSchema({
  scenario: optString(20),
  events: optEnum(["1"]),
});

export const Route = createFileRoute("/_authenticated/app/forecast")({ component: Forecast, validateSearch });

function Forecast() {
  const { scenario, events } = Route.useSearch();
  return <ForecastPage scenarioId={scenario} openEvents={events === "1"} />;
}
