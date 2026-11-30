export type BundleSection = "industry" | "strategy";
export type BundleIcon =
  | "pickaxe" | "landmark" | "heart-pulse" | "battery-charging" | "cpu" | "building"
  | "coins" | "shield" | "trending-up" | "globe" | "sprout" | "leaf";
export type Holding = { ticker: string; name: string };
export type WeightedHolding = Holding & { weight: number };
export type Bundle = {
  slug: string;
  name: string;
  section: BundleSection;
  icon: BundleIcon;
  colour: string;
  description: string;
  whyText: string;
  holdings: readonly Holding[];
};

export const BUNDLES: readonly Bundle[];
export const BUNDLE_SECTIONS: readonly { id: BundleSection; label: string; intro: string }[];
export function bundleBySlug(slug: string): Bundle | null;
export function equalWeights(count: number): number[];
export function weightedHoldings(bundle: Bundle): WeightedHolding[];
export function tickerInitials(ticker: string): string;
