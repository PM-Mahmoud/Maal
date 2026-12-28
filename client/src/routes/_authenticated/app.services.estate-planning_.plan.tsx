import { createFileRoute } from "@tanstack/react-router";
import { WillBuilder } from "@/components/maal/estate/builder/WillBuilder";
import { BUILDER_SCREENS } from "@/components/maal/estate/search";
import type { Screen, WillType } from "../../../../shared/estate-will.mjs";

// Will builder: one screen per step. ?type starts or switches the plan, ?step opens a screen.
type Search = { step?: Screen; type?: WillType };
const TYPES = ["basic", "full", "islamic"];

export const Route = createFileRoute("/_authenticated/app/services/estate-planning_/plan")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(BUILDER_SCREENS.includes(search.step as Screen) ? { step: search.step as Screen } : {}),
    ...(TYPES.includes(search.type as string) ? { type: search.type as WillType } : {}),
  }),
  component: EstateWillBuilder,
});

function EstateWillBuilder() {
  const { step, type } = Route.useSearch();
  return <WillBuilder step={step} type={type} />;
}
