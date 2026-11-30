import { createFileRoute } from "@tanstack/react-router";
import { EstateWizard } from "@/components/maal/estate/wizard/EstateWizard";
import { WIZARD_STEPS, type WizardStep } from "@/components/maal/estate/api";

// Estate planning wizard (HEL-161 to HEL-165): full screen over the app shell, one step per screen.
type Search = { step?: WizardStep };

export const Route = createFileRoute("/_authenticated/app/services/estate-planning_/plan")({
  validateSearch: (search: Record<string, unknown>): Search =>
    (WIZARD_STEPS as readonly string[]).includes(search.step as string) ? { step: search.step as WizardStep } : {},
  component: EstatePlanWizard,
});

function EstatePlanWizard() {
  const { step } = Route.useSearch();
  return <EstateWizard step={step ?? "hub"} />;
}
