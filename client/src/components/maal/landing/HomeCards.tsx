import {
  ChevronRight, Clock, EllipsisVertical, Flag, HeartPulse, HousePlus, Info, Shield, Sparkles, TrendingUp,
} from "lucide-react";
import { easeBoth, easeOut, runningTotal } from "../../../../../shared/motion.mjs";
import { HOME_SAMPLE } from "../../../../../shared/home-sample.mjs";
import { usePlayOnce } from "../motion/usePlayOnce";

// Homepage previews of real app cards (Figma "App card / …" components, used
// on Homepage page 02). Figures are the sample member Alex Morgan's, the
// canonical sample set (homepage-cards-design): assets $202,520 = super
// $79,228 + investments $80,082 + cash $43,210; HECS-HELP $18,200.
// These are pictures of the app, so nothing inside is focusable: controls
// are spans, and each preview carries a plain-text summary for screen readers.

const ICON = { strokeWidth: 1.75, "aria-hidden": true } as const;

export const money = (n: number) => `$${n.toLocaleString("en-AU")}`;
/** Fades and settles an element in as its moment arrives. */
export const arrive = (q: number, from = 10) => (q < 1 ? { opacity: q, transform: `translateY(${from * (1 - q)}px)` } : undefined);

export function Header({ label, chevron = true, children }: { label: string; chevron?: boolean; children?: React.ReactNode }) {
  return (
    <div className="hc-head">
      <span className="hc-label">{label}</span>
      {chevron && <ChevronRight size={14} {...ICON} className="hc-head-chev" />}
      <span className="hc-spacer" />
      {children}
    </div>
  );
}

const IconBtn = ({ children }: { children: React.ReactNode }) => <span className="hc-iconbtn">{children}</span>;

// Net worth line, YTD (Figma chart 109:332, 718×190).
const NW_LINE =
  "M0 176 C 18 168 34 160 52 162 S 84 172 104 170 S 132 150 150 140 S 178 136 196 124 S 226 104 244 110 " +
  "S 270 126 290 116 S 318 84 340 82 S 368 98 388 92 S 414 62 436 60 S 466 74 486 66 S 514 40 536 40 " +
  "S 564 52 584 44 S 612 22 634 22 S 664 30 684 18 S 706 8 718 4";

export function NetWorthCard() {
  return (
    <div className="hc-card hc-nw">
      <Header label="Net worth">
        <IconBtn><EllipsisVertical size={16} {...ICON} /></IconBtn>
        <IconBtn><Sparkles size={16} {...ICON} /></IconBtn>
      </Header>
      <div className="hc-body hc-gap16">
        <div className="hc-row">
          <div className="hc-value">
            <span className="hc-num-l">$184,320</span>
            <span className="hc-change"><TrendingUp size={14} {...ICON} />+$2,140 (1.2%) this month</span>
          </div>
          <span className="hc-spacer" />
          <span className="hc-seg hc-nw-seg">
            <span className="on">Net worth</span><span>Assets</span><span>Debt</span>
          </span>
        </div>
        <svg className="hc-chart" viewBox="0 0 718 190" preserveAspectRatio="none" aria-hidden>
          <defs>
            <linearGradient id="hc-nw-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity=".12" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${NW_LINE} L718 190 L0 190 Z`} fill="url(#hc-nw-fill)" />
          <path d={NW_LINE} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="hc-ranges">
          {["1W", "1M", "3M", "YTD", "ALL"].map((r) => <span key={r} className={r === "YTD" ? "on" : undefined}>{r}</span>)}
        </div>
        <span className="hc-btn">Add account</span>
      </div>
    </div>
  );
}

export function FinancialHealthCard() {
  return (
    <div className="hc-card hc-pad hc-gap14 hc-r14">
      <div className="hc-fh-head">
        <HeartPulse size={14} {...ICON} />
        <span>FINANCIAL HEALTH</span>
        <ChevronRight size={12} {...ICON} />
      </div>
      <div className="hc-score-tile">
        <span>HelloMaal Score</span>
        <span className="hc-num-l">72</span>
        <span>out of 100 · up 8</span>
      </div>
      <span className="hc-link">See your financial health <ChevronRight size={16} {...ICON} /></span>
    </div>
  );
}

export function BudgetCard() {
  return (
    <div className="hc-card">
      <Header label="Budget in December">
        <IconBtn><Sparkles size={16} {...ICON} /></IconBtn>
      </Header>
      <div className="hc-body hc-gap10">
        <div className="hc-row"><span className="hc-muted">Left to spend</span><span className="hc-spacer" /><span className="hc-num-m">$1,014</span></div>
        <div className="hc-bar hc-bar8"><span style={{ width: "71%" }} /></div>
        <div className="hc-row hc-small hc-muted"><span>Spent $2,486 of $3,500</span><span className="hc-spacer" /><span>26 days left</span></div>
        <span className="hc-btn">Edit budget</span>
      </div>
    </div>
  );
}

const GOALS = [
  { name: "Emergency fund", icon: Shield, saved: "$18,900", target: "$25,200", pct: 75 },
  { name: "Home deposit", icon: HousePlus, saved: "$34,500", target: "$120,000", pct: 29, behind: true },
  { name: "Japan trip", icon: Flag, saved: "$2,400", target: "$6,000", pct: 40 },
];

/** Goal Trajectory: each goal's bar fills to where it is today. */
export function GoalsCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(1.6);
  return (
    <div className="hc-card hc-pad hc-gap14 hc-r14 hc-goals" ref={ref}>
      <div className="hc-row">
        <span className="hc-title">Goals</span>
        <span className="hc-spacer" />
        <span className="hc-link">See all <ChevronRight size={16} {...ICON} /></span>
      </div>
      {GOALS.map((g, i) => (
        <div className="hc-goal" key={g.name}>
          <span className="hc-tile"><g.icon size={18} {...ICON} /></span>
          <div className="hc-goal-main">
            <span className="hc-goal-name">
              {g.name}
              {g.behind && <span className="hc-behind"><Clock size={14} {...ICON} />Behind</span>}
            </span>
            <div className="hc-bar hc-bar6"><span style={{ width: `${g.pct * easeBoth(t, 0.1 + i * 0.25, 1 + i * 0.25)}%` }} /></div>
            <span className="hc-small hc-faint">{g.saved} of {g.target}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

const PILLARS: [string, number][] = [
  ["Liquidity", 80], ["Debt-to-income", 74], ["Super adequacy", 62], ["Wealth accumulation", 70], ["Risk protection", 68],
];
// 270° gauge: r 80, stroke 14, gap at the bottom (Figma Gauge 112:1977).
const ARC = 2 * Math.PI * 80 * 0.75;

/** Financial Health Score: the ring fills, then each part. */
export function ScoreCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  const q = easeBoth(t, 0.1, 1.2);
  return (
    <div className="hc-card hc-score" ref={ref}>
      <Header label="HelloMaal Score">
        <IconBtn><Info size={16} {...ICON} /></IconBtn>
      </Header>
      <div className="hc-body hc-gap16">
        <div className="hc-gauge-row">
          <div className="hc-gauge">
            <svg viewBox="0 0 180 180" width="180" height="180" aria-hidden>
              <circle cx="90" cy="90" r="80" fill="none" className="hc-gauge-track" strokeWidth="14"
                strokeDasharray={`${ARC} 999`} transform="rotate(135 90 90)" />
              <circle cx="90" cy="90" r="80" fill="none" stroke="currentColor" strokeWidth="14"
                strokeDasharray={`${ARC * 0.72 * q} 999`} transform="rotate(135 90 90)" />
            </svg>
            <span className="hc-num-xl">{Math.round(72 * q)}</span>
            <span className="hc-small hc-muted hc-gauge-sub">out of 100</span>
          </div>
          <div className="hc-pillars">
            {PILLARS.map(([name, v], i) => (
              <div key={name} className="hc-pillar">
                <div className="hc-row hc-small"><span>{name}</span><span className="hc-spacer" /><span className="hc-muted">{v}</span></div>
                <div className="hc-bar hc-bar6"><span style={{ width: `${v * easeOut(t, 0.7 + i * 0.15, 1.2 + i * 0.15)}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
        <div className="hc-summary">
          <span className="hc-summary-head"><Sparkles size={16} {...ICON} />Summary</span>
          <p className="hc-small">You keep a healthy cash buffer and carry no credit card debt. Topping up super and checking your cover are the quickest ways to lift your score.</p>
        </div>
        <span className="hc-btn">See score factors</span>
      </div>
    </div>
  );
}


// "A question answered": the answer arrives, then the two ways to clear the
// debt grow as bars. The years are worked out in test/home-sample.test.js.
const { hecs } = HOME_SAMPLE;
const WAYS = [
  { label: "Compulsory repayments only", years: hecs.years },
  { label: `Adding ${money(hecs.extraMonthly)} a month`, years: hecs.yearsWithExtra },
];

export function AiAnswer() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2.1);
  return (
    <div className="hc-ai" ref={ref}>
      <div className="hc-ai-q" style={arrive(easeOut(t, 0, 0.3))}><span>How fast can I clear my HECS?</span></div>
      <div className="hc-ai-a">
        <p style={arrive(easeOut(t, 0.35, 0.65))}>
          In about <b>{hecs.years} years</b>. On your {money(hecs.income)} income you repay <b>{money(hecs.yearly)}</b> a year
          through tax, against a balance of <b>{money(hecs.balance)}</b>.
        </p>
        {WAYS.map((w, i) => {
          const at = 0.75 + i * 0.4;
          return (
            <div key={w.label} className="hc-pillar" style={arrive(easeOut(t, at, at + 0.35))}>
              <div className="hc-row hc-small"><span>{w.label}</span><span className="hc-spacer" /><b>{w.years} years</b></div>
              <div className="hc-bar hc-bar8"><span style={{ width: `${(w.years / hecs.years) * 100 * easeBoth(t, at + 0.1, at + 0.7)}%` }} /></div>
            </div>
          );
        })}
        <p style={arrive(easeOut(t, 1.6, 2))}>This assumes your income stays the same and 2.8% indexation each June. Would you like to see it in your forecast?</p>
      </div>
      <p className="hc-small hc-faint">Sample figures.</p>
    </div>
  );
}

const ASSETS = [
  { name: "Super", amount: 79228, pct: 39, o: 1 },
  { name: "Investments", amount: 80082, pct: 40, o: 0.6 },
  { name: "Cash", amount: 43210, pct: 21, o: 0.3 },
];
const HECS = 18200;

// "Accounts add up": each account drops into the bar and net worth recounts;
// the HECS debt arrives last and takes it back down.
const ADD_AT = [0.2, 0.55, 0.9, 1.4];

export function WhereItSitsCard() {
  const [ref, t] = usePlayOnce<HTMLDivElement>(2);
  const q = ADD_AT.map((at) => easeOut(t, at, at + 0.4));
  const assets = ASSETS.map((a) => a.amount);
  return (
    <div className="hc-card" ref={ref}>
      <Header label="Where it sits" chevron={false} />
      <div className="hc-body hc-gap14">
        <div className="hc-value">
          <span className="hc-small hc-muted">Net worth</span>
          <span className="hc-num-l">{money(runningTotal([...assets, -HECS], t, ADD_AT))}</span>
        </div>
        <div className="hc-row hc-strong"><span>Assets</span><span className="hc-spacer" /><span className="hc-tab">{money(runningTotal(assets, t, ADD_AT))}</span></div>
        <div className="hc-stack hc-stack-grow">
          {ASSETS.map((a, i) => <span key={a.name} style={{ width: `${a.pct * q[i]}%`, opacity: a.o }} />)}
        </div>
        {ASSETS.map((a, i) => (
          <div key={a.name} className="hc-legend hc-small" style={arrive(q[i], -16)}>
            <span className="hc-sq" style={{ opacity: a.o }} />
            <span>{a.name}</span><span className="hc-spacer" /><span>{money(a.amount)}</span><span className="hc-muted">{a.pct}%</span>
          </div>
        ))}
        <div className="hc-rule" />
        <div className="hc-row hc-strong"><span>Debts</span><span className="hc-spacer" /><span className="hc-tab">{money(Math.round(HECS * q[3]))}</span></div>
        <div className="hc-stack hc-stack-grow hc-debt"><span style={{ width: `${100 * q[3]}%` }} /></div>
        <div className="hc-legend hc-small" style={arrive(q[3], -16)}>
          <span className="hc-sq hc-sq-debt" />
          <span>HECS-HELP</span><span className="hc-spacer" /><span>{money(HECS)}</span><span className="hc-muted">100%</span>
        </div>
      </div>
    </div>
  );
}
