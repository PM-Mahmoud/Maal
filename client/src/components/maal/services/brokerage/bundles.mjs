// Placeholder AU bundles (2026-11-30): content to be revisited with Mahmoud / a licensed partner.
//
// Pure data and maths for Brokerage > Explore bundles (HEL-158). No DOM, no
// I/O, so test/brokerage-bundles.test.js can import it under plain Node.
// Every holding is an ASX-listed company with its ASX ticker. Bundles are
// illustrative themed lists for education: no performance figures, no
// recommendations, and weights are equal for illustration only.
//
// `icon` is a lucide icon key resolved in bundles.ts; `colour` is a group name
// in shared/category-colours.mjs used to tint the bundle's icon tile and hero.

/** @type {readonly import("./bundles.d.mts").Bundle[]} */
export const BUNDLES = Object.freeze([
  // Industry bundles
  {
    slug: "asx-miners",
    name: "ASX Miners",
    section: "industry",
    icon: "pickaxe",
    colour: "Business",
    description: "Large Australian resources companies that mine iron ore, copper, coal, lithium and other materials.",
    whyText: "Mining is one of the largest parts of the ASX. Looking at these companies together shows how much of the local market is linked to global demand for raw materials, and how commodity prices can affect a whole sector at once.",
    holdings: [
      { ticker: "BHP", name: "BHP Group" },
      { ticker: "RIO", name: "Rio Tinto" },
      { ticker: "FMG", name: "Fortescue" },
      { ticker: "S32", name: "South32" },
      { ticker: "MIN", name: "Mineral Resources" },
      { ticker: "IGO", name: "IGO Limited" },
    ],
  },
  {
    slug: "big-banks",
    name: "Big Banks",
    section: "industry",
    icon: "landmark",
    colour: "Financial",
    description: "Australia’s four major banks and a large diversified financial group.",
    whyText: "Banks make up a large share of the ASX 200. Grouping them shows how concentrated the Australian market is in financials, and why interest rate changes and the housing market get so much attention.",
    holdings: [
      { ticker: "CBA", name: "Commonwealth Bank of Australia" },
      { ticker: "WBC", name: "Westpac Banking Corporation" },
      { ticker: "NAB", name: "National Australia Bank" },
      { ticker: "ANZ", name: "ANZ Group Holdings" },
      { ticker: "MQG", name: "Macquarie Group" },
    ],
  },
  {
    slug: "healthcare-leaders",
    name: "Healthcare Leaders",
    section: "industry",
    icon: "heart-pulse",
    colour: "Health & Wellness",
    description: "ASX-listed companies in medical devices, plasma therapies, pathology and medical imaging software.",
    whyText: "Several of the largest ASX healthcare companies earn most of their revenue overseas. This list helps show how healthcare differs from other sectors, with research spending, regulation and long product cycles shaping each business.",
    holdings: [
      { ticker: "CSL", name: "CSL Limited" },
      { ticker: "RMD", name: "ResMed" },
      { ticker: "COH", name: "Cochlear" },
      { ticker: "SHL", name: "Sonic Healthcare" },
      { ticker: "FPH", name: "Fisher & Paykel Healthcare" },
      { ticker: "PME", name: "Pro Medicus" },
    ],
  },
  {
    slug: "renewables-battery-metals",
    name: "Renewables & Battery Metals",
    section: "industry",
    icon: "battery-charging",
    colour: "Savings & Investments",
    description: "Lithium and battery-metal producers alongside energy retailers investing in renewable generation.",
    whyText: "The energy transition touches both mining and electricity. This list puts lithium producers next to energy companies so you can see two different ways ASX businesses are linked to the same theme.",
    holdings: [
      { ticker: "PLS", name: "Pilbara Minerals" },
      { ticker: "LTR", name: "Liontown Resources" },
      { ticker: "IGO", name: "IGO Limited" },
      { ticker: "MIN", name: "Mineral Resources" },
      { ticker: "AGL", name: "AGL Energy" },
      { ticker: "ILU", name: "Iluka Resources" },
    ],
  },
  {
    slug: "aussie-tech",
    name: "Aussie Tech",
    section: "industry",
    icon: "cpu",
    colour: "Auto & Transport",
    description: "ASX-listed software, data centre and online platform companies.",
    whyText: "Technology is a small part of the ASX compared with some overseas markets. Seeing these companies together shows the range of local tech businesses, from accounting software to logistics platforms and data centres.",
    holdings: [
      { ticker: "XRO", name: "Xero" },
      { ticker: "WTC", name: "WiseTech Global" },
      { ticker: "NXT", name: "NEXTDC" },
      { ticker: "CPU", name: "Computershare" },
      { ticker: "TNE", name: "TechnologyOne" },
      { ticker: "CAR", name: "CAR Group" },
    ],
  },
  {
    slug: "property-trusts",
    name: "Property Trusts",
    section: "industry",
    icon: "building",
    colour: "Housing",
    description: "Real estate investment trusts that own shopping centres, offices, industrial estates and residential communities.",
    whyText: "A-REITs let investors hold a share of large property portfolios through the ASX. This list shows the different types of property they own and why they are often discussed alongside interest rates.",
    holdings: [
      { ticker: "GMG", name: "Goodman Group" },
      { ticker: "SCG", name: "Scentre Group" },
      { ticker: "SGP", name: "Stockland" },
      { ticker: "GPT", name: "GPT Group" },
      { ticker: "MGR", name: "Mirvac Group" },
      { ticker: "DXS", name: "Dexus" },
    ],
  },

  // Strategy bundles
  {
    slug: "dividend-payers",
    name: "Dividend Payers",
    section: "strategy",
    icon: "coins",
    colour: "Income",
    description: "Large ASX companies with a long history of paying dividends, many with franking credits attached.",
    whyText: "Dividends and franking credits are a distinctive part of investing in Australia. This list helps show how dividend imputation works and why some investors look at income as well as share prices. Past dividends do not mean future dividends.",
    holdings: [
      { ticker: "CBA", name: "Commonwealth Bank of Australia" },
      { ticker: "WBC", name: "Westpac Banking Corporation" },
      { ticker: "NAB", name: "National Australia Bank" },
      { ticker: "TLS", name: "Telstra Group" },
      { ticker: "WES", name: "Wesfarmers" },
      { ticker: "WOW", name: "Woolworths Group" },
      { ticker: "BHP", name: "BHP Group" },
    ],
  },
  {
    slug: "steady-stalwarts",
    name: "Steady Stalwarts",
    section: "strategy",
    icon: "shield",
    colour: "Transfers",
    description: "Established companies in supermarkets, telecommunications, toll roads and gas pipelines.",
    whyText: "These businesses provide everyday goods and essential infrastructure. The list helps explain what people mean by defensive companies, and why demand for some services changes less with the economy. Share prices can still fall.",
    holdings: [
      { ticker: "WES", name: "Wesfarmers" },
      { ticker: "WOW", name: "Woolworths Group" },
      { ticker: "COL", name: "Coles Group" },
      { ticker: "TLS", name: "Telstra Group" },
      { ticker: "TCL", name: "Transurban Group" },
      { ticker: "APA", name: "APA Group" },
    ],
  },
  {
    slug: "mid-cap-movers",
    name: "Mid-cap Movers",
    section: "strategy",
    icon: "trending-up",
    colour: "Food & Dining",
    description: "Established ASX companies outside the very largest names, across retail, infrastructure, chemicals and healthcare.",
    whyText: "Mid-sized companies sit between the household names and smaller listed businesses. This list helps show how company size can relate to risk, volatility and how widely a company is covered by analysts.",
    holdings: [
      { ticker: "JBH", name: "JB Hi-Fi" },
      { ticker: "SUL", name: "Super Retail Group" },
      { ticker: "ALX", name: "Atlas Arteria" },
      { ticker: "ORI", name: "Orica" },
      { ticker: "ANN", name: "Ansell" },
      { ticker: "TWE", name: "Treasury Wine Estates" },
    ],
  },
  {
    slug: "global-earners",
    name: "Global Earners",
    section: "strategy",
    icon: "globe",
    colour: "Travel & Lifestyle",
    description: "ASX-listed companies that earn a large share of their revenue outside Australia.",
    whyText: "Some ASX companies do most of their business overseas. This list helps show how currency movements and offshore economies can affect Australian-listed companies, separately from the local economy.",
    holdings: [
      { ticker: "CSL", name: "CSL Limited" },
      { ticker: "RMD", name: "ResMed" },
      { ticker: "COH", name: "Cochlear" },
      { ticker: "ALL", name: "Aristocrat Leisure" },
      { ticker: "BXB", name: "Brambles" },
      { ticker: "CPU", name: "Computershare" },
    ],
  },
  {
    slug: "small-caps-to-watch",
    name: "Small Caps to Watch",
    section: "strategy",
    icon: "sprout",
    colour: "Other",
    description: "Established smaller ASX companies in furniture, homewares, food service, online retail and engineering.",
    whyText: "Smaller listed companies can be less widely followed and their share prices can move more sharply. This list helps show what small caps are and why they are usually considered higher risk than large companies.",
    holdings: [
      { ticker: "NCK", name: "Nick Scali" },
      { ticker: "ADH", name: "Adairs" },
      { ticker: "CKF", name: "Collins Foods" },
      { ticker: "KGN", name: "Kogan.com" },
      { ticker: "PWH", name: "PWR Holdings" },
      { ticker: "BAP", name: "Bapcor" },
    ],
  },
  {
    slug: "ethical-leaders",
    name: "Ethical Leaders",
    section: "strategy",
    icon: "leaf",
    colour: "Gifts & Donations",
    description: "Large ASX companies that commonly appear in sustainability-screened indices. Inclusion varies by index and method.",
    whyText: "Ethical and sustainability indices use different screens, so the same company can be included by one and excluded by another. This list helps show how screening works. Check each index’s own methodology before relying on any label.",
    holdings: [
      { ticker: "CSL", name: "CSL Limited" },
      { ticker: "COH", name: "Cochlear" },
      { ticker: "RMD", name: "ResMed" },
      { ticker: "BXB", name: "Brambles" },
      { ticker: "XRO", name: "Xero" },
      { ticker: "GMG", name: "Goodman Group" },
    ],
  },
]);

export const BUNDLE_SECTIONS = Object.freeze([
  { id: "industry", label: "Industry bundles", intro: "Companies grouped by the industry they operate in." },
  { id: "strategy", label: "Strategy bundles", intro: "Companies grouped around a common investing idea." },
]);

/** Find a bundle by slug, or null. */
export function bundleBySlug(slug) {
  return BUNDLES.find((bundle) => bundle.slug === slug) ?? null;
}

/**
 * Equal illustrative weights in percent, to two decimals. Each holding gets
 * floor(10000 / n) basis points and the last holding takes the remainder, so
 * the weights always sum to exactly 100.
 */
export function equalWeights(count) {
  if (!Number.isInteger(count) || count <= 0) return [];
  const each = Math.floor(10000 / count);
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? 10000 - each * (count - 1) : each) / 100);
}

/** Holdings with their equal illustrative weight attached. */
export function weightedHoldings(bundle) {
  const weights = equalWeights(bundle.holdings.length);
  return bundle.holdings.map((holding, i) => ({ ...holding, weight: weights[i] }));
}

/** Initials for a ticker chip: the first two characters. */
export function tickerInitials(ticker) {
  return String(ticker).slice(0, 2);
}
