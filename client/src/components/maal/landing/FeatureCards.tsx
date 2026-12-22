import {
  BriefcaseBusiness, CalendarClock, Check, FileText, GraduationCap, HandCoins, House, Sparkles, Zap,
} from "lucide-react";
import { easeBoth, easeOut, runningTotal } from "../../../../../shared/motion.mjs";
import { HOME_SAMPLE } from "../../../../../shared/home-sample.mjs";
import { usePlayOnce } from "../motion/usePlayOnce";
import { Header, arrive, money } from "./HomeCards";

// Homepage pictures of the app's other products, one per line of the homepage
// copy. Same rules as HomeCards: sample member's figures (HOME_SAMPLE, checked
// in test/home-sample.test.js), nothing focusable, each one plays once.

const ICON = { strokeWidth: 1.75, "aria-hidden": true } as const;
const pct = (n: number) => `${n}%`;

/** Cash Flow & Spend Intelligence: transactions sort into categories and the budget fills. */
export function SpendCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  const { budget, categories, bill } = HOME_SAMPLE.spending;
  const at = categories.map((_, i) => 0.15 + i * 0.22);
  const spent = runningTotal(categories.map((c) => c.amount), t, at);
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Spending in December" chevron={false} />
      <div className="hc-body hc-gap14">
        <div className="hc-value">
          <span className="hc-small hc-muted">Left to spend</span>
          <span className="hc-num-l">{money(budget - spent)}</span>
        </div>
        <div className="hc-stack hc-stack-grow">
          {categories.map((c, i) => <span key={c.name} style={{ width: pct((c.amount / budget) * 100 * easeOut(t, at[i], at[i] + 0.4)), background: c.colour }} />)}
        </div>
        {categories.map((c, i) => (
          <div key={c.name} className="hc-legend hc-small" style={arrive(easeOut(t, at[i], at[i] + 0.4), -16)}>
            <span className="hc-sq" style={{ background: c.colour }} />
            <span>{c.name}</span><span className="hc-spacer" /><span className="hc-tab">{money(c.amount)}</span>
          </div>
        ))}
        <div className="hc-rule" />
        <div className="hc-legend hc-small" style={arrive(easeOut(t, 1.5, 1.9))}>
          <Zap size={16} {...ICON} /><span>{bill.name}, due {bill.due}</span><span className="hc-spacer" /><span className="hc-tab">{money(bill.amount)}</span>
        </div>
      </div>
    </div>
  );
}

// Donut: r 62, stroke 18, 2px gaps.
const RING = 2 * Math.PI * 62;

/** Portfolio & Asset Allocation: the ring draws one asset class at a time. */
export function AllocationCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(1.6);
  const parts = HOME_SAMPLE.portfolio;
  const total = parts.reduce((a, p) => a + p.amount, 0);
  const sweep = easeBoth(t, 0.1, 1.2) * 100;
  let from = 0;
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Allocation" chevron={false} />
      <div className="hc-body hc-donut-row">
        <div className="hc-donut">
          <svg viewBox="0 0 160 160" width="160" height="160" aria-hidden>
            <circle cx="80" cy="80" r="62" fill="none" className="hc-gauge-track" strokeWidth="18" />
            {parts.map((p) => {
              const start = from;
              from += p.pct;
              const len = Math.max(0, (Math.min(sweep, start + p.pct) - start) / 100) * RING - 2;
              if (len <= 0) return null;
              return <circle key={p.name} cx="80" cy="80" r="62" fill="none" stroke="currentColor" strokeWidth="18" opacity={p.shade}
                strokeDasharray={`${len} ${RING}`} transform={`rotate(${start * 3.6 - 90} 80 80)`} />;
            })}
          </svg>
          <span className="hc-donut-sum"><span className="hc-small hc-muted">Portfolio</span><b>{money(total)}</b></span>
        </div>
        <div className="hc-donut-key">
          {parts.map((p, i) => (
            <div key={p.name} className="hc-legend hc-small" style={arrive(easeOut(t, 0.3 + i * 0.3, 0.7 + i * 0.3))}>
              <span className="hc-sq" style={{ opacity: p.shade }} />
              <span>{p.name}</span><span className="hc-spacer" /><span className="hc-tab">{money(p.amount)}</span><span className="hc-muted">{pct(p.pct)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Equity Compensation: vested units fill in, quarter by quarter. */
export function EquityCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(1.8);
  const { granted, perQuarter, quarters, vestedQuarters, next } = HOME_SAMPLE.equity;
  const vested = perQuarter * vestedQuarters;
  const reached = easeBoth(t, 0.1, 1.3) * vestedQuarters;
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Vesting schedule" chevron={false} />
      <div className="hc-body hc-gap16">
        <div className="hc-row">
          <div className="hc-value"><span className="hc-small hc-muted">Vested</span><span className="hc-num-l">{Math.round(reached * perQuarter).toLocaleString("en-AU")}</span></div>
          <span className="hc-spacer" />
          <div className="hc-value hc-right"><span className="hc-small hc-muted">Unvested</span><span className="hc-num-l hc-muted">{(granted - Math.round(reached * perQuarter)).toLocaleString("en-AU")}</span></div>
        </div>
        <div className="hc-steps">
          {Array.from({ length: quarters }, (_, i) => (
            <span key={i} style={{ height: pct(((i + 1) / quarters) * 100) }}>
              <i style={{ transform: `scaleY(${Math.min(1, Math.max(0, reached - i))})` }} />
            </span>
          ))}
        </div>
        <div className="hc-legend hc-small" style={arrive(easeOut(t, 1.3, 1.7))}>
          <CalendarClock size={16} {...ICON} /><span>Next: {perQuarter} RSUs vest on {next}</span>
        </div>
        <span className="hs-sr-only">{vested} of {granted} RSUs vested</span>
      </div>
    </div>
  );
}

// Shapes only: no dollar axis, because these curves are drawn, not worked out.
const BASE = "M0 150 C 90 138 160 112 240 78 S 380 18 440 22 S 560 62 620 88";
const CHANGED = "M0 150 C 60 142 96 136 118 130 L 126 154 C 190 142 250 116 320 82 S 420 42 470 48 S 570 88 620 116";
const EVENTS = [
  { label: "Home purchase", icon: House, at: 0.9 },
  { label: "Private education", icon: GraduationCap, at: 1.15 },
  { label: "Career break", icon: BriefcaseBusiness, at: 1.4 },
];

/** Long-Horizon Forecasting: today's path draws, then the path with life events. */
export function ForecastCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2.4);
  const draw = (a: number, b: number) => ({ pathLength: 1, strokeDasharray: 1, strokeDashoffset: 1 - easeBoth(t, a, b) });
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Forecast" chevron={false} />
      <div className="hc-body hc-gap14">
        <div className="hc-legend hc-small">
          <span className="hc-key hc-key-dash" /><span className="hc-muted">Today’s path</span>
          <span className="hc-key" /><span>With your decisions</span>
        </div>
        <svg className="hc-fc" viewBox="0 0 620 170" preserveAspectRatio="none" aria-hidden>
          <line x1="440" x2="440" y1="0" y2="170" className="hc-fc-mark" vectorEffect="non-scaling-stroke" />
          <path d={BASE} fill="none" className="hc-fc-base" vectorEffect="non-scaling-stroke" style={{ opacity: easeOut(t, 0, 0.6) }} />
          <path d={CHANGED} fill="none" stroke="currentColor" strokeWidth="2.5" {...draw(0.6, 2)} />
        </svg>
        <div className="hc-row hc-small hc-muted hc-axis"><span>Today</span><span style={{ left: "71%" }}>Retire at 67</span></div>
        <div className="hc-chips">
          {EVENTS.map((e) => <span key={e.label} style={arrive(easeOut(t, e.at, e.at + 0.4))}><e.icon size={14} {...ICON} />{e.label}</span>)}
        </div>
      </div>
    </div>
  );
}

/** Automated Zakat Engine: each balance arrives and the zakat adds up. */
export function ZakatCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  const { lines, due, reminder } = HOME_SAMPLE.zakat;
  const at = [0.2, 0.6, 1];
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Zakat" chevron={false} />
      <div className="hc-body hc-gap14">
        <div className="hc-value">
          <span className="hc-small hc-muted">Your zakat</span>
          <span className="hc-num-l">{money(runningTotal(lines.map((l) => l.zakat), t, at))}</span>
        </div>
        {lines.map((l, i) => (
          <div key={l.name} className="hc-legend hc-small" style={arrive(easeOut(t, at[i], at[i] + 0.4), -16)}>
            <Check size={16} {...ICON} /><span>{l.name}</span><span className="hc-spacer" /><span className="hc-tab">{money(l.counted)}</span>
          </div>
        ))}
        <div className="hc-rule" />
        <div className="hc-legend hc-small" style={arrive(easeOut(t, 1.5, 1.9))}>
          <HandCoins size={16} {...ICON} /><span>Due {due}. Reminder set for {reminder}.</span>
        </div>
      </div>
    </div>
  );
}

const FILES = ["Tax return 2025–26.pdf", "Super statement.pdf", "Home insurance policy.pdf", "Signed will.pdf"];

/** Encrypted Document Vault: documents file themselves, then a question is asked about one. */
export function VaultCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Vault" chevron={false} />
      <div className="hc-body hc-gap14">
        {FILES.map((f, i) => {
          const at = 0.15 + i * 0.28;
          return (
            <div key={f} className="hc-file" style={arrive(easeOut(t, at, at + 0.4), -14)}>
              <span className="hc-tile"><FileText size={18} {...ICON} /></span><span>{f}</span><span className="hc-spacer" />
              <span className="hc-done" style={{ transform: `scale(${easeOut(t, at + 0.3, at + 0.6)})` }}><Check size={13} strokeWidth={2.25} aria-hidden /></span>
            </div>
          );
        })}
        <div className="hc-askline hc-small" style={arrive(easeOut(t, 1.45, 1.85))}><Sparkles size={16} {...ICON} />What is the excess on my home insurance?</div>
      </div>
    </div>
  );
}

const WILL_STEPS = ["About you", "Who carries out your wishes", "What you own", "Who inherits", "Review"];

/** Guided Will Builder: the questionnaire completes one step at a time. */
export function WillCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2.1);
  const at = (i: number) => 0.2 + i * 0.32;
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Estate planning" chevron={false}><span className="hl-soon">Beta</span></Header>
      <div className="hc-body hc-gap14">
        <span className="hc-seg hc-seg-fill"><span className="on">Basic</span><span>Full</span><span>Islamic</span></span>
        <div className="hc-bar hc-bar6"><span style={{ width: pct(WILL_STEPS.reduce((a, _, i) => a + easeOut(t, at(i), at(i) + 0.35), 0) * 20) }} /></div>
        {WILL_STEPS.map((s, i) => {
          const q = easeOut(t, at(i), at(i) + 0.35);
          return (
            <div key={s} className="hc-file">
              <span className="hc-done hc-done-ring"><i style={{ transform: `scale(${q})` }}><Check size={13} strokeWidth={2.25} aria-hidden /></i></span>
              <span className={q < 0.5 ? "hc-muted" : undefined}>{s}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
