import { Link } from "@tanstack/react-router";

// Photo: Jonathan Dick, OSFS, Unsplash (https://unsplash.com/photos/3Pe084m26hg),
// free Unsplash licence. Reuses the fern texture already shipped under
// client/public/images/coming-soon/ (credited in coming-soon/features.ts).
const PHOTO = "/images/coming-soon/cfp-sessions";

/** Empty state (HEL-142): photo hero, connect CTA and a frosted allocation preview. */
export function EmptyHero({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="iv-hero" aria-labelledby="iv-hero-title">
      <img className="iv-hero-photo" src={`${PHOTO}-900.jpg`} srcSet={`${PHOTO}-900.jpg 900w, ${PHOTO}.jpg 1600w`}
        sizes="(max-width: 900px) 100vw, 1200px" alt="" aria-hidden decoding="async" />
      <div className="iv-hero-scrim" aria-hidden />
      <div className="iv-hero-inner">
        <h1 id="iv-hero-title" className="iv-hero-title"><em>Track</em> your investments</h1>
        <p className="iv-hero-lines">
          <span>From ASX shares and ETFs to crypto and managed funds,</span>{" "}
          <span>see everything you own and how it is tracking in one place.</span>
        </p>
        <Link to="/app/accounts/connect" className="iv-hero-btn">Connect your accounts</Link>
        <button type="button" className="iv-hero-link" onClick={onAdd}>or add a holding manually</button>

        <div className="iv-glass" aria-hidden>
          <div className="iv-glass-head"><span>Allocation at a glance</span><span className="iv-glass-plus">+</span></div>
          {[
            { label: "Australian shares", now: 46, target: 40 },
            { label: "International shares", now: 31, target: 35 },
            { label: "Crypto", now: 9, target: 5 },
            { label: "Cash", now: 14, target: 20 },
          ].map((r) => (
            <div key={r.label} className="iv-glass-row">
              <p>{r.label}</p>
              <div className="iv-glass-bar"><i style={{ width: `${r.now * 1.6}%` }} /></div>
              <div className="iv-glass-bar iv-glass-bar--dash"><i style={{ width: `${r.target * 1.6}%` }} /></div>
              <p className="iv-glass-meta"><span>Current {r.now}%</span><span>Example mix {r.target}%</span></p>
            </div>
          ))}
        </div>
        <p className="iv-hero-foot">Bank and brokerage connections are read-only, through Australia’s Consumer Data Right.</p>
      </div>
    </section>
  );
}
