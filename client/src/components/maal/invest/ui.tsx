import type { ComponentType, ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChartPie, Clock, Layers, Newspaper } from "lucide-react";
import { InstitutionLogo } from "@/components/maal/InstitutionLogo";
import { displaySymbol, pct, tone } from "./format";
import type { Holding } from "./api";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "./investments.css";

/**
 * Root of every Investments tab (Figma page 23, 168:30). `.hp` brings the
 * signed-off card look shared with Home (card, label, icon buttons, briefs);
 * `.iv` holds everything that is Investments only (investments.css).
 */
export function InvestPage({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={`mh hp iv ${className}`}>
      <div className="mh-page">
        {/* The top bar shows "Investments"; the tab name is for screen readers. */}
        <h1 className="sr-only">{title}</h1>
        {children}
      </div>
    </div>
  );
}

/** Two-state switch (Live balance estimate, Pro view). */
export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id: string }) {
  return (
    <span className="iv-switch-row">
      <label htmlFor={id}>{label}</label>
      <button id={id} type="button" role="switch" aria-checked={checked} className="iv-switch" onClick={() => onChange(!checked)}>
        <i aria-hidden />
      </button>
    </span>
  );
}

/** Tinted % pill with a trend arrow (Figma "3.05% ↗"). Public data: never blurred. */
export function PctPill({ value, signed = false, suffix }: { value: number | null; signed?: boolean; suffix?: string }) {
  if (value === null) return <span className="iv-muted-dash">–</span>;
  const t = tone(value);
  const text = pct(signed ? value : Math.abs(value), signed);
  return (
    <span className="iv-pill" data-tone={t}>
      {text}
      {t === "up" && <ArrowUpRight aria-hidden />}{t === "down" && <ArrowDownRight aria-hidden />}
      <span className="sr-only">{t === "down" ? " down" : t === "up" ? " up" : ""}{suffix ? ` ${suffix}` : ""}</span>
    </span>
  );
}

/** Lettered round tile tinted by asset class (no third-party logos). */
export function HoldingLogo({ symbol, kind, institution, name, size = 28 }: {
  symbol: string | null; kind: Holding["kind"]; institution?: string | null; name?: string; size?: number;
}) {
  if (!symbol && institution) return <InstitutionLogo name={institution} size={size} />;
  const letter = (displaySymbol(symbol) || name || "?").charAt(0).toUpperCase();
  return (
    <span className="iv-mono" data-kind={kind} aria-hidden style={{ width: size, height: size, fontSize: Math.round(size * 0.43) }}>
      {letter}
    </span>
  );
}

/** ASX open / closed pill. */
export function MarketPill({ label, open }: { label: string; open: boolean }) {
  return <span className="iv-market" data-open={open ? "true" : "false"}><Clock aria-hidden />{label}</span>;
}

type Benefit = { icon: ComponentType<{ "aria-hidden"?: boolean }>; title: string; text: string };
const BENEFITS: Benefit[] = [
  { icon: ChartPie, title: "See your whole portfolio", text: "Track every account and holding, with daily balance changes." },
  { icon: Layers, title: "Understand your allocation", text: "See how your money is spread across ETFs, shares and crypto." },
  { icon: Newspaper, title: "Follow the market", text: "HelloMaal AI sums up what moved the ASX and why." },
];

/**
 * Locked state before the member has any holdings (Figma 180:3738 / 180:4369).
 * Brokerage connections don't exist yet, so the button adds a holding by hand
 * and the note says connections are coming (feature-label rule).
 */
export function LockedState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="iv-locked">
      <section className="iv-hero" aria-labelledby="iv-hero-title">
        <h2 id="iv-hero-title" className="iv-hero-title"><em>Track</em> your investments</h2>
        <p className="iv-hero-text">See all your shares, ETFs and crypto in one place, with HelloMaal AI to help you understand them.</p>
        <button type="button" className="iv-btn iv-btn--light" onClick={onAdd}>Add your investments</button>
        <div className="iv-hero-preview" aria-hidden>
          <i className="iv-hp-head" />
          {[88, 64, 50, 34].map((w) => (
            <span key={w}><i className="iv-hp-label" /><i><b style={{ width: `${w}%` }} /></i></span>
          ))}
        </div>
        <p className="iv-hero-note">Brokerage connections are coming soon. For now, add your shares, ETFs and crypto by hand.</p>
      </section>
      <section className="mh-card iv-benefits" aria-labelledby="iv-benefits-h">
        <h2 id="iv-benefits-h" className="mh-card-label">Benefits</h2>
        <div className="iv-benefits-grid">
          {BENEFITS.map(({ icon: Icon, title, text }) => (
            <div key={title} className="iv-benefit">
              <span className="iv-tile" aria-hidden><Icon aria-hidden /></span>
              <div><p className="iv-benefit-title">{title}</p><p>{text}</p></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Mobile foot note under each tab (Figma 554:151548). */
export function MarketNote() {
  return <p className="iv-footnote">Market data may be delayed. Past performance is not a reliable indicator of future performance. General information only.</p>;
}
