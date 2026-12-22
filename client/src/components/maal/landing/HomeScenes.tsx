import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Archive, ArrowUp, BriefcaseBusiness, Calculator, ChartNoAxesColumn, ChartPie, Check, Eye, Gift, Goal, GraduationCap, HeartPulse,
  House, Plus, Repeat, Settings, Sparkles, Telescope, WalletCards,
} from "lucide-react";
import { easeBoth, easeOut, runningTotal } from "../../../../../shared/motion.mjs";
import { HOME_SAMPLE } from "../../../../../shared/home-sample.mjs";
import { MaalLogo } from "../MaalLogo";
import { usePlayOnce } from "../motion/usePlayOnce";
import { BudgetCard, FinancialHealthCard, NetWorthCard, arrive, money } from "./HomeCards";
import { Rosette } from "./Rosette";
import "./home.css";

// The homepage's larger pictures (HEL-357): the app window under the opening,
// the engraved account cards in Track, the forecast in Plan, the score rings
// and the Ask conversation. The page's words live in routes/index.tsx. Figures
// come from HOME_SAMPLE and each animation plays once (DESIGN.md section 8).

const ICON = { strokeWidth: 1.75, "aria-hidden": true } as const;
const { assets, spending, hecs, score } = HOME_SAMPLE;

// ── Opening: the app's Home screen ─────────────────────────────────────────

const MENU: [string, typeof House][] = [
  ["Home", House], ["Spending", WalletCards], ["Budget", Calculator], ["Recurring", Repeat], ["Investments", ChartPie],
  ["Equity", ChartNoAxesColumn], ["Forecast", Telescope], ["Goals", Goal], ["Financial health", HeartPulse],
  ["HelloMaal AI", Sparkles], ["Vault", Archive],
];

/** A picture of the whole app window, so nothing in it can be focused. */
export function AppWindow() {
  return (
    <div className="hx-window" aria-hidden>
      <div className="hx-side">
        <span className="hx-side-logo"><MaalLogo height={26} /></span>
        {MENU.map(([label, Icon], i) => <span key={label} className={i === 0 ? "hx-side-item on" : "hx-side-item"}><Icon size={17} {...ICON} />{label}</span>)}
        <span className="hx-side-ask"><Sparkles size={16} {...ICON} />Ask HelloMaal<i><ArrowUp size={15} strokeWidth={2} /></i></span>
      </div>
      <div className="hx-screen">
        <span className="hx-hello">Good morning, Alex</span>
        <div className="hx-topbar">
          <span className="hx-capsule"><span className="on">Overview</span><span>Accounts</span><span>Ask</span></span>
          <span className="hx-capsule hx-actions">
            {[Eye, Gift, Plus, Sparkles, Settings].map((Icon, i) => <Icon key={i} size={17} {...ICON} />)}
            <span className="on">AM</span>
          </span>
        </div>
        <div className="hx-cols"><NetWorthCard /><div className="hx-col"><FinancialHealthCard /><BudgetCard /></div></div>
      </div>
    </div>
  );
}

// ── Track: accounts add up ─────────────────────────────────────────────────

const ACCOUNTS = [
  { key: "cash", name: "Cash", amount: assets.cash, lobes: 5, colour: "#07583F" },
  { key: "super", name: "Super", amount: assets.super, lobes: 7, colour: "#DCE4DE" },
  { key: "invest", name: "Investments", amount: assets.investments, lobes: 6, colour: "#E6ECE7" },
  { key: "hecs", name: "HECS-HELP", amount: -hecs.balance, lobes: 9, colour: "#C2412D" },
];
const DEAL_AT = [0.2, 0.55, 0.9, 1.4];
const signed = (n: number) => (n < 0 ? `−${money(-n)}` : money(n));

/** "Accounts add up": the film's cards are dealt one at a time and net worth recounts; the debt lands last. */
export function AccountCards() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  const q = DEAL_AT.map((at) => easeOut(t, at, at + 0.4));
  const owned = ACCOUNTS.filter((a) => a.amount > 0);
  return (
    <div className="hx-accounts" ref={ref} aria-hidden>
      <div className="hx-sum">
        <span>Net worth</span>
        <strong>{money(runningTotal(ACCOUNTS.map((a) => a.amount), t, DEAL_AT))}</strong>
        <span className="hx-sum-bar">{owned.map((a, i) => <i key={a.key} className={a.key} style={{ flexGrow: a.amount, transform: `scaleX(${q[i]})` }} />)}</span>
      </div>
      <div className="hx-fan">
        {ACCOUNTS.map((a, i) => (
          <div key={a.key} className={`hx-acct ${a.key}`} style={{ opacity: q[i], translate: `0 ${32 * (1 - q[i])}px` }}>
            <b>{a.name}</b>
            <Rosette size={176} lobes={a.lobes} colour={a.colour} line={0.6} />
            <span>{signed(a.amount)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Plan: a forecast whose decisions switch on and off ─────────────────────

const DECISIONS = [
  { key: "home", label: "Home purchase", icon: House, at: 0.2 },
  { key: "school", label: "Private education", icon: GraduationCap, at: 0.36 },
  { key: "break", label: "Career break", icon: BriefcaseBusiness, at: 0.52 },
] as const;
type Weights = Record<(typeof DECISIONS)[number]["key"], number>;
const NONE: Weights = { home: 0, school: 0, break: 0 };
const ALL: Weights = { home: 1, school: 1, break: 1 };
const RETIRE_AT = 0.72;

const ramp = (x: number, a: number, b: number) => { const v = Math.min(1, Math.max(0, (x - a) / (b - a))); return v * v * (3 - 2 * v); };

// The shape of a forecast, as a share of the chart's height. These curves are
// drawn, not worked out, so the chart has no dollar figures and says so.
function heightAt(x: number, w: Weights) {
  const grow = 0.12 + 0.68 * Math.sin((Math.min(1, x / RETIRE_AT) * Math.PI) / 2) ** 1.9;
  const drawDown = x > RETIRE_AT ? 1 - 1.15 * (x - RETIRE_AT) ** 1.25 : 1;
  const cost = w.home * 0.14 * ramp(x, 0.195, 0.215) * (1 - 0.55 * ramp(x, 0.3, 0.9))
    + w.school * 0.1 * ramp(x, 0.34, 0.56)
    + w.break * 0.09 * ramp(x, 0.51, 0.6);
  return Math.max(0.03, grow * drawDown - cost);
}
const POINTS = 160;
const curve = (w: Weights) => Array.from({ length: POINTS + 1 }, (_, i) => `${i ? "L" : "M"}${((i / POINTS) * 1000).toFixed(1)} ${((1 - heightAt(i / POINTS, w)) * 1000).toFixed(1)}`).join(" ");
const TODAY = curve(NONE);

/** Moves the weights to where they were asked to go in 0.3s, or at once with reduced motion. */
function useBlend(target: Weights): Weights {
  const [now, setNow] = useState(target);
  const shown = useRef(target);
  useEffect(() => {
    const from = shown.current;
    const put = (w: Weights) => { shown.current = w; setNow(w); };
    if (from === target) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { put(target); return; }
    const start = performance.now();
    let raf = requestAnimationFrame(function step(at) {
      const q = easeOut(Math.max(0, (at - start) / 1000), 0, 0.3);
      const mix = (k: keyof Weights) => from[k] + (target[k] - from[k]) * q;
      put(q < 1 ? { home: mix("home"), school: mix("school"), break: mix("break") } : target);
      if (q < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [target]);
  return now;
}

/** Long-Horizon Forecasting: the path with decisions draws once, then answers each switch. `children` is the page's own copy. */
export function Forecast({ children }: { children: ReactNode }) {
  const [on, setOn] = useState<Weights>(ALL);
  const w = useBlend(on);
  const [ref, t] = usePlayOnce<HTMLDivElement>(2.2);
  const drawn = easeBoth(t, 0.2, 1.8);
  const path = curve(w);
  const chosen = DECISIONS.filter((d) => on[d.key]).map((d) => d.label.toLowerCase());
  return (
    <>
      <div className="hx-fc-head">
        <div>{children}</div>
        <div className="hx-switches" role="group" aria-label="Decisions in the sample forecast">
          {DECISIONS.map((d) => (
            <button key={d.key} type="button" aria-pressed={on[d.key] === 1} onClick={() => setOn({ ...on, [d.key]: on[d.key] ? 0 : 1 })}>
              <d.icon size={16} {...ICON} />{d.label}<i>{on[d.key] === 1 && <Check size={12} strokeWidth={2.5} aria-hidden />}</i>
            </button>
          ))}
        </div>
      </div>
      <p className="hs-sr-only" aria-live="polite">
        Sample chart: today’s path to retirement{chosen.length ? ` beside a lower path with ${chosen.join(" and ")}` : ", with no decisions added"}.
      </p>
      <div className="hx-fc" ref={ref} aria-hidden>
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <path d={TODAY} className="hx-fc-today" vectorEffect="non-scaling-stroke" />
        </svg>
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{ clipPath: `inset(-20px ${100 * (1 - drawn)}% 0 0)` }}>
          <defs>
            <linearGradient id="hx-fc-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#DCF1CB" stopOpacity=".3" /><stop offset="1" stopColor="#DCF1CB" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${path} L1000 1000 L0 1000 Z`} fill="url(#hx-fc-fill)" />
          <path d={path} className="hx-fc-new" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className="hx-fc-retire" style={{ left: `${RETIRE_AT * 100}%` }} />
        {DECISIONS.map((d) => (
          <span key={d.key} className="hx-pin" style={{ left: `${d.at * 100}%`, height: `${heightAt(d.at, w) * 100}%`, opacity: w[d.key] * easeOut(drawn, d.at, d.at + 0.12) }}>
            <i><d.icon size={16} {...ICON} /></i>
          </span>
        ))}
      </div>
      <div className="hx-fc-axis" aria-hidden><span>Today</span><span style={{ left: `${RETIRE_AT * 100}%` }}>Retire at 67</span></div>
      <p className="hx-fc-note"><span><i className="dash" />Today’s path</span><span><i />With your decisions</span><span>Illustration only. Not a prediction.</span></p>
    </>
  );
}

// ── Plan: the score as the film's five rings ───────────────────────────────

const TICKS = 80;

/** Financial Health Score: the rings fill together and the score counts up. */
export function ScoreRings() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(1.8);
  const q = easeBoth(t, 0.1, 1.5);
  const lowest = score.parts.reduce((a, b) => (b.points < a.points ? b : a));
  return (
    <div className="hc-card hx-score" ref={ref}>
      <div className="hx-rings">
        <svg viewBox="-196 -196 392 392" aria-hidden>
          {score.parts.map((p, ring) => {
            const r = 84 + ring * 23;
            const filled = Math.round((p.points / 100) * TICKS * q);
            return (
              <g key={p.name} className={`hx-ring${ring}`}>
                {Array.from({ length: TICKS }, (_, i) => {
                  const a = (i / TICKS) * 2 * Math.PI - Math.PI / 2;
                  return <line key={i} x1={r * Math.cos(a)} y1={r * Math.sin(a)} x2={(r + 16) * Math.cos(a)} y2={(r + 16) * Math.sin(a)} className={i < filled ? undefined : "off"} />;
                })}
              </g>
            );
          })}
        </svg>
        <span><b>{Math.round(score.total * q)}</b>out of 100</span>
      </div>
      <div className="hx-parts">
        {score.parts.map((p) => (
          <div key={p.name} className="hc-row hc-small"><span>{p.name}</span><span className="hc-spacer" /><b>{p.points}</b></div>
        ))}
      </div>
      <p className="hc-small hc-muted">{lowest.name} has the most room to lift your score.</p>
    </div>
  );
}

// ── Ask: tap a question, see the answer ────────────────────────────────────

const spent = spending.categories.reduce((a, c) => a + c.amount, 0);
const bySize = [...spending.categories].sort((a, b) => b.amount - a.amount);
const QUESTIONS: { q: string; a: ReactNode; bars: { label: string; value: string; share: number }[]; note?: string }[] = [
  {
    q: "How fast can I clear my HECS?",
    a: <>In about <b>{hecs.years} years</b>. On your {money(hecs.income)} income you repay <b>{money(hecs.yearly)}</b> a year through tax, against a balance of <b>{money(hecs.balance)}</b>.</>,
    bars: [
      { label: "Compulsory repayments only", value: `${hecs.years} years`, share: 1 },
      { label: `Adding ${money(hecs.extraMonthly)} a month`, value: `${hecs.yearsWithExtra} years`, share: hecs.yearsWithExtra / hecs.years },
    ],
    note: "This assumes your income stays the same and 2.8% indexation each June.",
  },
  {
    q: "Where is my money going each month?",
    a: <>Mostly <b>{bySize[0].name.toLowerCase()}</b>. It’s <b>{money(bySize[0].amount)}</b> of the {money(spent)} you’ve spent this month.</>,
    bars: bySize.slice(0, 3).map((c) => ({ label: c.name, value: money(c.amount), share: c.amount / bySize[0].amount })),
  },
];

/** "A question answered": the answer arrives, then its bars grow. */
function Answer({ item }: { item: (typeof QUESTIONS)[number] }) {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2.2);
  return (
    <div className="hx-chat" ref={ref}>
      <p className="hx-chat-q" style={arrive(easeOut(t, 0, 0.3))}>{item.q}</p>
      <p style={arrive(easeOut(t, 0.35, 0.65))}>{item.a}</p>
      {item.bars.map((b, i) => {
        const at = 0.7 + i * 0.3;
        return (
          <div key={b.label} className="hc-pillar" style={arrive(easeOut(t, at, at + 0.35))}>
            <div className="hc-row hc-small"><span>{b.label}</span><span className="hc-spacer" /><b>{b.value}</b></div>
            <div className="hc-bar hc-bar8"><span style={{ width: `${b.share * 100 * easeBoth(t, at + 0.1, at + 0.7)}%` }} /></div>
          </div>
        );
      })}
      {item.note && <p className="hc-small hc-muted" style={arrive(easeOut(t, 1.6, 2))}>{item.note}</p>}
      <p className="hc-small hc-muted hx-chat-foot">Sample figures.</p>
    </div>
  );
}

export function AskDemo() {
  const [open, setOpen] = useState(0);
  return (
    <>
      <div className="hx-questions" role="group" aria-label="Example questions">
        {QUESTIONS.map((x, i) => <button key={x.q} type="button" aria-pressed={i === open} onClick={() => setOpen(i)}>{x.q}</button>)}
      </div>
      <div aria-live="polite"><Answer key={open} item={QUESTIONS[open]} /></div>
    </>
  );
}
