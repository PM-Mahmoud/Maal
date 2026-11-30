import { createFileRoute } from "@tanstack/react-router";
import { searchSchema, optScalar } from "@/lib/search-params";
import { ForecastPage } from "@/components/maal/forecast/ForecastPage";

// Forecast overview (redesign session 3, HEL-150 / HEL-152).
// ?scenario=<id> picks a saved scenario; ?events=1 opens "Add events or customise".
const validateSearch = searchSchema({
  // TanStack parses ?scenario=1 as a number, so accept either and use a string.
  scenario: optScalar(),
  events: optScalar(),
});

export const Route = createFileRoute("/_authenticated/app/forecast")({ component: Forecast, validateSearch });

function Forecast() {
  const { scenario, events } = Route.useSearch();
  const id = typeof scenario === "number" || (typeof scenario === "string" && /^\d{1,18}$/.test(scenario)) ? String(scenario) : undefined;
  return <ForecastPage scenarioId={id} openEvents={events === 1 || events === "1" || events === true} />;
}
