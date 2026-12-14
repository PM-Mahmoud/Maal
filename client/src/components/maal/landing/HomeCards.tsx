import {
  ChevronRight, Clock, EllipsisVertical, Flag, HeartPulse, HousePlus, Info, Shield, Sparkles, TrendingUp,
} from "lucide-react";

// Homepage previews of real app cards (Figma "App card / …" components, used
// on Homepage page 02). Figures are the sample member Alex Morgan's, the
// canonical sample set (homepage-cards-design): assets $202,520 = super
// $79,228 + investments $80,082 + cash $43,210; HECS-HELP $18,200.
// These are pictures of the app, so nothing inside is focusable: controls
// are spans, and each preview carries a plain-text summary for screen readers.

const ICON = { strokeWidth: 1.75, "aria-hidden": true } as const;

function Header({ label, chevron = true, children }: { label: string; chevron?: boolean; children?: React.ReactNode }) {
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

export function GoalsCard() {
  return (
    <div className="hc-card hc-pad hc-gap14 hc-r14 hc-goals">
      <div className="hc-row">
        <span className="hc-title">Goals</span>
        <span className="hc-spacer" />
        <span className="hc-link">See all <ChevronRight size={16} {...ICON} /></span>
      </div>
      {GOALS.map((g) => (
        <div className="hc-goal" key={g.name}>
          <span className="hc-tile"><g.icon size={18} {...ICON} /></span>
          <div className="hc-goal-main">
            <span className="hc-goal-name">
              {g.name}
              {g.behind && <span className="hc-behind"><Clock size={14} {...ICON} />Behind</span>}
            </span>
            <div className="hc-bar hc-bar6"><span style={{ width: `${g.pct}%` }} /></div>
            <span className="hc-small hc-faint">{g.saved} of {g.target}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

const PILLARS: [string, number][] = [["Savings", 80], ["Debt", 74], ["Super", 62], ["Wealth trajectory", 70], ["Protection", 68]];
// 270° gauge: r 80, stroke 14, gap at the bottom (Figma Gauge 112:1977).
const ARC = 2 * Math.PI * 80 * 0.75;

export function ScoreCard() {
  return (
    <div className="hc-card hc-score">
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
                strokeDasharray={`${ARC * 0.72} 999`} transform="rotate(135 90 90)" />
            </svg>
            <span className="hc-num-xl">72</span>
            <span className="hc-small hc-muted hc-gauge-sub">out of 100</span>
          </div>
          <div className="hc-pillars">
            {PILLARS.map(([name, v]) => (
              <div key={name} className="hc-pillar">
                <div className="hc-row hc-small"><span>{name}</span><span className="hc-spacer" /><span className="hc-muted">{v}</span></div>
                <div className="hc-bar hc-bar6"><span style={{ width: `${v}%` }} /></div>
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

export function AiAnswer() {
  return (
    <div className="hc-ai">
      <div className="hc-ai-q"><span>How is my net worth tracking, and what’s driving it?</span></div>
      <div className="hc-ai-a">
        <p>Your net worth is <b>$184,320</b> as of 8 December, up <b>$2,140 (1.2%)</b> since 1 November. Most of the rise came from saving, not market moves.</p>
        <ul>
          <li><b>Cash: $43,210</b> across 3 accounts, up $1,200 from saving</li>
          <li><b>Super: $79,228</b>, up $720 from contributions</li>
          <li><b>Investments: $80,082</b>, up $220 with market moves</li>
          <li><b>HECS-HELP: −$18,200</b>, unchanged until indexation on 1 June</li>
        </ul>
        <p>Would you like to see how your super is tracking against your retirement goal?</p>
      </div>
    </div>
  );
}

const ASSETS = [
  { name: "Super", value: "$79,228", pct: 39, o: 1 },
  { name: "Investments", value: "$80,082", pct: 40, o: 0.6 },
  { name: "Cash", value: "$43,210", pct: 21, o: 0.3 },
];

export function WhereItSitsCard() {
  return (
    <div className="hc-card">
      <Header label="Where it sits" chevron={false} />
      <div className="hc-body hc-gap14">
        <div className="hc-row hc-strong"><span>Assets</span><span className="hc-spacer" /><span>$202,520</span></div>
        <div className="hc-stack">
          {ASSETS.map((a) => <span key={a.name} style={{ flex: a.pct, opacity: a.o }} />)}
        </div>
        {ASSETS.map((a) => (
          <div key={a.name} className="hc-legend hc-small">
            <span className="hc-sq" style={{ opacity: a.o }} />
            <span>{a.name}</span><span className="hc-spacer" /><span>{a.value}</span><span className="hc-muted">{a.pct}%</span>
          </div>
        ))}
        <div className="hc-rule" />
        <div className="hc-row hc-strong"><span>Debts</span><span className="hc-spacer" /><span>$18,200</span></div>
        <div className="hc-stack hc-debt"><span style={{ flex: 1 }} /></div>
        <div className="hc-legend hc-small">
          <span className="hc-sq hc-sq-debt" />
          <span>HECS-HELP</span><span className="hc-spacer" /><span>$18,200</span><span className="hc-muted">100%</span>
        </div>
      </div>
    </div>
  );
}
