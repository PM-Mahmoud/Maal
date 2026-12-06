import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDownToLine, Compass, LayoutGrid, ShieldCheck, Wallet } from "lucide-react";
import { Disclaimer } from "@/components/maal/Disclaimer";
import { Sparkline } from "@/components/maal/Sparkline";
import "../../nav/nav.css";
import "../services.css";
import { BUNDLES, BUNDLE_ICONS } from "./bundle-catalogue";
import { ExploreBundles } from "./ExploreBundles";
import { ServiceFaq, ServiceNotify } from "./ServiceShared";
import "./brokerage.css";

const brokeragePath = "/app/services/brokerage";
const bundlesSearch = { tab: "bundles" } as const;
const heroBundles = ["renewables-battery-metals", "dividend-payers", "global-earners"]
  .map((slug) => BUNDLES.find((bundle) => bundle.slug === slug))
  .filter((bundle) => bundle !== undefined);
const balanceHistory = [62, 65, 64, 69, 67, 71, 75, 74, 78, 83, 80, 85];

const benefits = [
  {
    icon: Compass,
    title: "Profit-based by default",
    description: "HelloMaal’s approach focuses on profit-based options and avoids recommending new interest-bearing debt.",
  },
  {
    icon: ShieldCheck,
    title: "Licensed Australian providers",
    description: "Any future brokerage products would be provided by licensed Australian partners.",
  },
  {
    icon: LayoutGrid,
    title: "One view of your finances",
    description: "See supported investments alongside your other accounts in HelloMaal.",
  },
];

const faqs = [
  {
    question: "What is HelloMaal Brokerage?",
    answer: "It’s a preview of cash and investing options that may become available through Australian providers. You can register your interest in the options you’d like to hear about.",
  },
  {
    question: "Does HelloMaal hold my money?",
    answer: "No. HelloMaal does not open brokerage accounts, hold your money or place trades on your behalf.",
  },
  {
    question: "Who would provide the accounts?",
    answer: "Licensed Australian providers would manage their own accounts and set their eligibility requirements, fees and terms. Details will be shared if a product becomes available.",
  },
  {
    question: "Is this financial advice?",
    answer: "No. This information is educational. The balances and chart are examples. They do not show actual results or forecast future performance.",
  },
  {
    question: "How do I get notified?",
    answer: "Select Notify me on the option you’re interested in. We’ll let you know if it becomes available.",
  },
];

export function BrokeragePage({ showBundles }: { showBundles: boolean }) {
  return (
    <div className="service-page brokerage-page">
      <header className="mn-tabs brokerage-header">
        <h1 className="mn-tabs-title">Brokerage</h1>
        <nav className="mn-tabs-row" aria-label="Brokerage views">
          <Link to={brokeragePath} search={{}} activeOptions={{ exact: true }} className="mn-tab"
            data-active={!showBundles} aria-current={showBundles ? undefined : "page"}>
            Overview
          </Link>
          <Link to={brokeragePath} search={bundlesSearch} activeOptions={{ exact: true }} className="mn-tab"
            data-active={showBundles} aria-current={showBundles ? "page" : undefined}>
            Explore bundles
          </Link>
        </nav>
      </header>

      <div className="service-body">
        {showBundles ? (
          <ExploreBundles />
        ) : (
          <>
            <BrokerageHero />
            <section className="service-panel" aria-labelledby="brokerage-benefits">
              <h2 id="brokerage-benefits" className="service-label service-panel-label">Benefits</h2>
              <ul className="brokerage-benefits">
                {benefits.map(({ icon: Icon, title, description }) => (
                  <li key={title}>
                    <span className="brokerage-benefit-icon"><Icon size={17} aria-hidden="true" /></span>
                    <div>
                      <h3>{title}</h3>
                      <p>{description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
            <ServiceFaq items={faqs} />
          </>
        )}

        <footer className="service-fine">
          <p>Brokerage products are currently unavailable. Any future account would be opened with the provider directly and be subject to its terms.</p>
          <Disclaimer variant="inline" />
        </footer>
      </div>
    </div>
  );
}

function BrokerageHero() {
  return (
    <section className="service-hero brokerage-hero" aria-labelledby="brokerage-headline">
      {/* Photo by Steffen Schubert on Unsplash: https://unsplash.com/photos/close-up-of-lush-green-fern-fronds-in-soft-light-9OK2g3t-o7k */}
      <img
        className="service-hero-photo"
        src="/app/images/services/brokerage.jpg"
        srcSet="/app/images/services/brokerage-900.jpg 599w, /app/images/services/brokerage.jpg 1800w"
        sizes="(min-width: 768px) calc(100vw - 280px), 100vw"
        width={1800}
        height={2705}
        alt=""
        loading="eager"
        fetchPriority="high"
        decoding="async"
      />
      <div className="service-hero-scrim" aria-hidden="true" />
      <div className="service-hero-inner">
        <h2 className="service-headline" id="brokerage-headline">A clearer view of your <em>investing</em> options</h2>
        <p className="service-subhead">Preview ways to set money aside and invest through Australian providers.</p>

        <div className="service-glass-grid" data-columns="3">
          <ProductCard
            title="Cash account"
            description="See how a cash account could look alongside your savings."
            action={<ServiceNotify interestKey="brokerage-cash" label="Notify me about the cash account" />}
          >
            <dl className="brokerage-product-rows">
              <div><dt><Wallet size={16} aria-hidden="true" />Interest earned in July</dt><dd>$18.40</dd></div>
              <div><dt><Wallet size={16} aria-hidden="true" />Interest earned in August</dt><dd>$19.20</dd></div>
              <div><dt><ArrowDownToLine size={16} aria-hidden="true" />Deposit</dt><dd>$200.00</dd></div>
            </dl>
          </ProductCard>

          <ProductCard
            title="Automated index investing"
            description="See how an index portfolio can spread exposure across investments."
            action={<ServiceNotify interestKey="brokerage-index" label="Notify me about automated index investing" />}
          >
            <div className="brokerage-chart">
              <span className="brokerage-balance mh-amount">$8,450</span>
              <span className="brokerage-balance-label">Portfolio balance</span>
              <div className="brokerage-sparkline" aria-hidden="true">
                <Sparkline data={balanceHistory} width={280} height={68} />
              </div>
            </div>
          </ProductCard>

          <ProductCard
            title="Themed bundles"
            description="Explore examples of investments grouped around a common theme."
            action={<ServiceNotify interestKey="brokerage-bundles" label="Notify me about themed bundles" />}
          >
            <ul className="brokerage-product-rows">
              {heroBundles.map(({ slug, name, icon }) => {
                const Icon = BUNDLE_ICONS[icon];
                return <li key={slug}><Icon size={16} aria-hidden="true" />{name}</li>;
              })}
            </ul>
            <Link to={brokeragePath} search={bundlesSearch} className="service-cta" data-variant="outline">
              Explore bundles
            </Link>
          </ProductCard>
        </div>
      </div>
    </section>
  );
}

function ProductCard({
  title, description, children, action,
}: {
  title: string;
  description: string;
  children: ReactNode;
  action: ReactNode;
}) {
  return (
    <article className="service-glass brokerage-product">
      <header className="service-glass-head">
        <h3>{title}</h3>
        <span className="brokerage-example">Example</span>
      </header>
      <p className="brokerage-product-description">{description}</p>
      <div className="brokerage-product-content">{children}</div>
      <div className="brokerage-product-action">{action}</div>
    </article>
  );
}
