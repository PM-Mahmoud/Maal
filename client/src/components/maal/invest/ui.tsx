import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChartPie, Clock, Layers, Newspaper } from "lucide-react";
import { Example, ExampleFigure, ExampleLine, ExampleRows, Intro, type IntroBenefit } from "@/components/maal/app/Intro";
import { pct, tone } from "./format";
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

/** One pill per share market: ASX, then US. */
export function MarketPills({ markets }: { markets: ({ label: string; open: boolean } | undefined)[] }) {
  return <span className="iv-markets">{markets.map((m) => m && <MarketPill key={m.label} label={m.label} open={m.open} />)}</span>;
}

function MarketPill({ label, open }: { label: string; open: boolean }) {
  return <span className="iv-market" data-open={open ? "true" : "false"}><Clock aria-hidden />{label}</span>;
}

const BENEFITS: IntroBenefit[] = [
  { icon: ChartPie, title: "See your whole portfolio", text: "Track every account and holding, with daily balance changes." },
  { icon: Layers, title: "Understand your allocation", text: "See how your money is spread across ETFs, shares and crypto." },
  { icon: Newspaper, title: "Follow the market", text: "HelloMaal AI sums up what moved the ASX and Wall Street, and why." },
];

/**
 * Locked state before the member has any holdings (Figma 180:3738 / 180:4369).
 * Brokerage connections don't exist yet, so the button adds a holding by hand
 * and the note says connections are coming (feature-label rule).
 */
export function LockedState({ onAdd }: { onAdd: () => void }) {
  return (
    <Intro id="iv-intro" title="Track your investments" text="See all your shares, ETFs and crypto in one place."
      actions={<button type="button" className="it-btn" onClick={onAdd}>Add your investments</button>}
      note="Brokerage connections are coming soon. For now, add your shares, ETFs and crypto by hand."
      example={(
        <Example title="Portfolio">
          <ExampleFigure value="$48,200" />
          <ExampleLine points={[20, 23, 22, 27, 30, 28, 33, 37, 36, 41, 45]} />
          <ExampleRows rows={[
            { label: "ETFs", value: "$28,900", pct: 60 },
            { label: "Shares", value: "$14,500", pct: 30 },
            { label: "Crypto", value: "$4,800", pct: 10 },
          ]} />
        </Example>
      )}
      benefits={BENEFITS} />
  );
}

/** Mobile foot note under each tab (Figma 554:151548). */
export function MarketNote() {
  return <p className="iv-footnote">Market data may be delayed. Past performance is not a reliable indicator of future performance. General information only.</p>;
}
