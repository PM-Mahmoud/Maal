// Client wrapper for the placeholder AU bundles (bundles.mjs holds the pure
// data and weight maths so Node tests can import it).
import type { CSSProperties } from "react";
import {
  BatteryCharging, Building, Coins, Cpu, Globe, HeartPulse, Landmark, Leaf, Pickaxe, Shield, Sprout, TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { categoryStyle } from "../../../../../../shared/category-colours.mjs";
import type { BundleIcon } from "./bundles.mjs";

export { BUNDLES, BUNDLE_SECTIONS, bundleBySlug, equalWeights, tickerInitials, weightedHoldings } from "./bundles.mjs";
export type { Bundle, BundleSection, Holding, WeightedHolding } from "./bundles.mjs";

export const BUNDLE_ICONS: Record<BundleIcon, LucideIcon> = {
  pickaxe: Pickaxe,
  landmark: Landmark,
  "heart-pulse": HeartPulse,
  "battery-charging": BatteryCharging,
  cpu: Cpu,
  building: Building,
  coins: Coins,
  shield: Shield,
  "trending-up": TrendingUp,
  globe: Globe,
  sprout: Sprout,
  leaf: Leaf,
};

/** --cat / --cat-tint / --cat-ink for a category-colour group or a ticker. */
export function colourStyle(name: string): CSSProperties {
  return categoryStyle(name) as CSSProperties;
}

/** Ticker chips shown on a card: up to three, then a "+N" count. */
export const CHIP_LIMIT = 3;
