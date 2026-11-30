import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { BUNDLES, BUNDLE_ICONS, BUNDLE_SECTIONS, CHIP_LIMIT, colourStyle, type Bundle, type Holding } from "./bundle-catalogue";
import { TickerChip } from "./TickerChip";
import "./bundles.css";

// Brokerage > Explore bundles (HEL-158): two section cards of themed bundles.
// Each card links to /app/services/brokerage/bundles/$slug.
export function ExploreBundles() {
  return (
    <div className="bundles-sections">
      {BUNDLE_SECTIONS.map(({ id, label, intro }) => (
        <section key={id} className="service-panel bundles-section" aria-labelledby={`bundles-${id}`}>
          <h2 id={`bundles-${id}`} className="service-panel-label">{label}</h2>
          <p className="bundles-intro">{intro}</p>
          <ul className="bundles-grid" role="list">
            {BUNDLES.filter((bundle) => bundle.section === id).map((bundle) => (
              <li key={bundle.slug}><BundleCard bundle={bundle} /></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function BundleCard({ bundle }: { bundle: Bundle }) {
  const Icon = BUNDLE_ICONS[bundle.icon];
  return (
    <Link to="/app/services/brokerage/bundles/$slug" params={{ slug: bundle.slug }} className="bundle-card">
      <span className="bundle-card-head">
        <span className="bundle-icon" style={colourStyle(bundle.colour)}><Icon size={15} aria-hidden="true" /></span>
        <span className="bundle-card-name">{bundle.name}</span>
        <ChevronRight className="bundle-card-chevron" size={14} aria-hidden="true" />
      </span>
      <span className="bundle-card-description">{bundle.description}</span>
      <ChipStack holdings={bundle.holdings} />
    </Link>
  );
}

function ChipStack({ holdings }: { holdings: readonly Holding[] }) {
  const shown = holdings.slice(0, CHIP_LIMIT);
  const extra = holdings.length - shown.length;
  return (
    <span className="bundle-chips">
      {shown.map(({ ticker }) => <TickerChip key={ticker} ticker={ticker} />)}
      {extra > 0 && <span className="ticker-chip ticker-chip-count" aria-hidden="true">+{extra}</span>}
      <span className="sr-only">{holdings.length} companies</span>
    </span>
  );
}
