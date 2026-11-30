import { useState, type CSSProperties } from "react";
import { CalendarClock, ChartColumn, Calculator } from "lucide-react";
import { COST_STYLE, TAX_STYLE } from "./format";
import "../coming-soon/coming-soon.css";

// Hero photo: Wilhelm Gunkel on Unsplash (https://unsplash.com/photos/NX08eFxkKJQ), Unsplash Licence.
// Files: client/public/images/equity/equity.jpg (1600w) + equity-900.jpg.
const photo = (w?: 900) => `/app/images/equity/equity${w ? `-${w}` : ""}.jpg`;
const MOOD = { "--m-base": "#0C1520", "--m-a": "#4E6A86", "--m-b": "#22344A", "--m-c": "#B9C7D4" } as CSSProperties;

const BENEFITS = [
  { icon: ChartColumn, title: "Track every grant", text: "Options, rights and shares from every employer in one place, valued at the latest share price." },
  { icon: CalendarClock, title: "Know what's yours and when", text: "See what has vested, what vests next and how your schedule plays out over time." },
  { icon: Calculator, title: "See the cost of exercising", text: "Estimate what exercising would cost, including an indicative tax figure under Australia's employee share scheme rules." },
];

/** Empty state for both Equity tabs (HEL-153): photo hero, example card, benefits. */
export function EquityEmpty({ onAdd }: { onAdd: () => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="cs-root eq-empty">
      <section className="cs-hero" data-photo={failed ? undefined : "true"} style={MOOD} aria-labelledby="eq-hero-title">
        <div className="cs-hero-bg" aria-hidden />
        {!failed && (
          <img className="cs-hero-photo" src={photo()} srcSet={`${photo(900)} 900w, ${photo()} 1600w`}
            sizes="(min-width: 768px) calc(100vw - 300px), 100vw" width={1600} height={899} alt=""
            loading="eager" fetchPriority="high" decoding="async" onError={() => setFailed(true)} />
        )}
        <div className="cs-hero-scrim" aria-hidden />
        <div className="cs-hero-inner">
          <h2 id="eq-hero-title" className="cs-headline"><em>Understand</em> your equity</h2>
          <p className="cs-lines"><span>Follow your vesting, see what your grants are worth</span> <span>and what it would cost to exercise your options.</span></p>
          <button type="button" className="cs-btn" onClick={onAdd}>Add my equity</button>
          <div className="cs-glass eq-glass" aria-label="Example of the exercising options card">
            <div className="cs-glass-head"><span className="cs-label cs-glass-label">Exercising options</span><span className="cs-example">Example</span></div>
            <div className="cs-glass-body">
              <div className="eq-glass-top">
                <div><span className="eq-glass-k">Vested</span><span className="eq-glass-v">$60,000</span></div>
                <div className="eq-glass-ring" aria-hidden>
                  <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="42" className="eq-glass-track" /><circle cx="50" cy="50" r="42" className="eq-glass-arc" strokeDasharray="190 264" transform="rotate(-90 50 50)" /></svg>
                  <span>$27,872<small>Total exercise cost</small></span>
                </div>
                <div className="eq-glass-right"><span className="eq-glass-k">Unvested</span><span className="eq-glass-v">$40,000</span></div>
              </div>
              <dl className="cs-kv cs-kv-rows">
                <div><dt><span className="eq-swatch eq-swatch--dot" style={COST_STYLE} aria-hidden />Cost of exercise</dt><dd>$18,000</dd></div>
                <div><dt><span className="eq-swatch eq-swatch--dot" style={TAX_STYLE} aria-hidden />Tax from exercise</dt><dd>$9,872</dd></div>
              </dl>
            </div>
          </div>
          <p className="cs-reassure">Your details stay private to you. Estimates are educational, not tax advice.</p>
        </div>
      </section>
      <section className="cs-panel" aria-labelledby="eq-benefits">
        <h2 id="eq-benefits" className="cs-label cs-panel-label">Benefits</h2>
        <ul className="cs-benefits">
          {BENEFITS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="cs-benefit">
              <span className="cs-benefit-icon"><Icon aria-hidden strokeWidth={1.6} /></span>
              <div><h3 className="cs-benefit-title">{title}</h3><p className="cs-benefit-text">{text}</p></div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
