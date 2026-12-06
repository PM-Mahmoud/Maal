import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import "../services.css";
import { BUNDLE_ICONS, bundleBySlug, colourStyle, weightedHoldings, type Bundle } from "./bundle-catalogue";
import { ServiceNotify } from "./ServiceShared";
import { TickerChip } from "./TickerChip";
import "./brokerage.css";
import "./bundles.css";

const bundlesSearch = { tab: "bundles" } as const;
// Whole weights show as "25%", others always with two decimals ("16.66%").
const formatWeight = (weight: number) => (Number.isInteger(weight) ? String(weight) : weight.toFixed(2));

// Brokerage > bundle detail (HEL-158) at /app/services/brokerage/bundles/$slug.
export function BundleDetail({ slug }: { slug: string }) {
  const bundle = bundleBySlug(slug);
  return (
    <div className="service-page brokerage-page">
      <div className="service-body">
        <div className="bundle-detail">
          <Link to="/app/services/brokerage" search={bundlesSearch} className="bundle-back">
            <ArrowLeft size={14} aria-hidden="true" />Back
          </Link>
          {bundle ? <BundleContent bundle={bundle} /> : <BundleNotFound />}
        </div>

        <footer className="service-fine">
          <p>Bundles are illustrative themed lists of ASX-listed companies for education. They are not recommendations or advice, and weights are equal for illustration. HelloMaal does not offer these as a product today.</p>
          <p>Brokerage products are currently unavailable. Any future account would be opened with the provider directly and be subject to its terms.</p>
          <Disclaimer variant="inline" />
        </footer>
      </div>
    </div>
  );
}

function BundleContent({ bundle }: { bundle: Bundle }) {
  const Icon = BUNDLE_ICONS[bundle.icon];
  const holdings = weightedHoldings(bundle);
  return (
    <>
      <section className="bundle-hero" style={colourStyle(bundle.colour)} aria-labelledby="bundle-heading">
        <span className="bundle-hero-icon"><Icon size={24} aria-hidden="true" /></span>
        <h1 id="bundle-heading">{bundle.name}</h1>
        <p>{bundle.description}</p>
      </section>

      <div className="bundle-detail-grid">
        <section className="service-panel" aria-labelledby="bundle-holdings">
          <h2 id="bundle-holdings" className="service-panel-label">{holdings.length} holdings</h2>
          <ul className="bundle-holdings">
            {holdings.map(({ ticker, name, weight }) => (
              <li key={ticker}>
                <TickerChip ticker={ticker} size="md" />
                <span className="bundle-holding-name">
                  <strong>{name}</strong>
                  <span>ASX: {ticker}</span>
                </span>
                <span className="bundle-holding-weight">{formatWeight(weight)}%</span>
              </li>
            ))}
          </ul>
        </section>

        <div className="bundle-side">
          <section className="service-panel bundle-why" aria-labelledby="bundle-why">
            <h2 id="bundle-why" className="service-panel-label">Why this theme</h2>
            <p>{bundle.whyText}</p>
          </section>
          <section className="service-panel bundle-notify" aria-label="Get notified">
            <ServiceNotify interestKey="brokerage-bundles" label={`Notify me about ${bundle.name} and other bundles`} />
            <p>HelloMaal doesn’t offer bundles today. We’ll let you know if themed investing becomes available through a licensed Australian provider.</p>
          </section>
        </div>
      </div>
    </>
  );
}

function BundleNotFound() {
  return (
    <section className="service-panel bundle-missing" aria-labelledby="bundle-missing">
      <h1 id="bundle-missing">We couldn’t find that bundle</h1>
      <p>It may have been renamed or removed.</p>
      <Link to="/app/services/brokerage" search={bundlesSearch} className="service-cta">See all bundles</Link>
    </section>
  );
}
