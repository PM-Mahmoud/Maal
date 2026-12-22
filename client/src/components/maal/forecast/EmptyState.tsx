import { Link } from "@tanstack/react-router";
import { CalendarHeart, ChartSpline, Gauge, Plus } from "lucide-react";
import { FaqRow } from "./Sections";

/**
 * Hero photo for the Forecast pages. Left null until a photo is approved
 * (contact sheet first, Unsplash free licence; credit goes in this comment and
 * the files in client/public/images/forecast/hero{,-900}.jpg). The textured
 * gradient below stands in until then.
 */
export const HERO_PHOTO: { src: string; src900: string; credit: string } | null = null;

/** /app/forecast before the first scenario: photo hero, benefits and FAQs. */
export function EmptyState() {
  return (
    <div className="fc-body">
      <section className="fc-hero" aria-labelledby="fc-hero-title" data-photo={HERO_PHOTO ? "true" : undefined}>
        <div className="fc-hero-bg" aria-hidden />
        {HERO_PHOTO && (
          <img className="fc-hero-photo" src={HERO_PHOTO.src} srcSet={`${HERO_PHOTO.src900} 900w, ${HERO_PHOTO.src} 1600w`}
            sizes="(min-width: 768px) calc(100vw - 300px), 100vw" alt="" fetchPriority="high" decoding="async" />
        )}
        <div className="fc-hero-inner">
          <h2 id="fc-hero-title" className="fc-hero-title"><em>Forecast</em> your financial future</h2>
          <p className="fc-hero-lines">Stress-test major decisions like a home purchase, private education, or career break, through to retirement.</p>
          <Link to="/app/forecast/new" className="fc-hero-btn">Start forecasting</Link>
          <GlassPreview />
        </div>
      </section>

      <section className="mh-card">
        <div className="mh-card-head"><h2 className="mh-card-label m-0 font-normal">Benefits</h2></div>
        <ul className="fc-benefits">
          <li><ChartSpline aria-hidden /><div><strong>See your future net worth</strong><p>Your linked accounts, income and spending project your net worth and cash flow to retirement and beyond.</p></div></li>
          <li><CalendarHeart aria-hidden /><div><strong>Add life’s big moments</strong><p>A home purchase, private education or a career break. See how each event could shift your path before it happens.</p></div></li>
          <li><Gauge aria-hidden /><div><strong>Pressure-test your plan</strong><p>Hundreds of simulated markets estimate how likely your savings are to last, with the Age Pension and super rules built in.</p></div></li>
        </ul>
      </section>

      <FaqRow />
    </div>
  );
}

/** Frosted example card in the hero (illustrative figures, labelled as an example). */
function GlassPreview() {
  const pts = [8, 12, 15, 21, 26, 33, 41, 47, 52, 55, 54, 50, 46, 41];
  const w = 260, h = 90;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * w).toFixed(1)},${(h - (p / 60) * h).toFixed(1)}`).join("");
  return (
    <div className="fc-glass" aria-label="Example forecast">
      <div className="fc-glass-head"><span className="fc-label-w">% of success</span><span className="fc-example">Example</span><Plus aria-hidden className="fc-glass-plus" /></div>
      <div className="fc-glass-body">
        <div className="fc-glass-stats">
          <div><small>Chance of success</small><strong>86%</strong></div>
          <div><small>Median net worth at 92</small><strong className="mh-amount">$1,240,000</strong></div>
        </div>
        <svg viewBox={`0 0 ${w} ${h}`} className="fc-glass-chart" aria-hidden>
          <path d={`${path}L${w},${h}L0,${h}Z`} className="fc-glass-fill" />
          <path d={path} className="fc-glass-line" />
          <line x1={w * 0.62} x2={w * 0.62} y1={0} y2={h} className="fc-glass-stem" />
        </svg>
        <div className="fc-glass-axis"><span>Today</span><span>Age 50</span><span>Age 67</span><span>Age 92</span></div>
      </div>
    </div>
  );
}
