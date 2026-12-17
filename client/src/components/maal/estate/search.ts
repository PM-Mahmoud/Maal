import type { Screen } from "../../../../../shared/estate-will.mjs";

// Search-param constants for the estate routes. They live apart from the
// components because a route's validateSearch stays in the main bundle: importing
// them from Dashboard or WillBuilder pulled the whole estate UI into first load.

export const DASH_TABS = [
  { key: "overview", label: "Overview" }, { key: "summary", label: "Summary" }, { key: "people", label: "People" }, { key: "documents", label: "Documents" },
] as const;
export type DashTab = (typeof DASH_TABS)[number]["key"];

export const BUILDER_SCREENS: Screen[] = ["basics", "executors", "assets", "inherits", "relatives", "shares", "bequest", "instructions", "review"];
