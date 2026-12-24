import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Bell, Calculator, ChevronDown, ChevronRight, CircleCheck, Clock, Flag, Gauge, Gift, GraduationCap, HandCoins,
  HeartPulse, HousePlus, ScrollText, Landmark, Moon, Newspaper, PiggyBank, Shield, Sparkles, Sprout, Sun, Target, TrendingDown,
  TrendingUp, X,
} from "lucide-react";
import type { MaalScore } from "@/lib/maalScore";
import { getMarketIndices } from "@/lib/markets.functions";
import { getUsage } from "@/lib/usage.functions";
import { getReferrals } from "@/lib/referrals.functions";
import { getNotificationPrefs } from "@/lib/notification-prefs.functions";
import { getWill } from "../estate/api";
import { briefKeys, getMarketBrief, getWeeklyRecap } from "../briefs/api";
import { WeeklyRecapStory } from "../briefs/WeeklyRecapStory";
import { MarketBriefStory } from "../briefs/MarketBriefStory";
import type { HomeBudgetSummary } from "../../../../../shared/home-budget.mjs";
import { goalStatus, isPastDue } from "../../../../../shared/goals.mjs";
import { AskSparkButton, HomeCard } from "./HomeCard";
import { aud } from "./format";
import { dismissCard, useCardDismissed, usePrivacy } from "./prefs";
import type { HomeGoal } from "./useHomeData";
import guilloche from "./guilloche.svg";

const orderStyle = (order?: number) => (order ? ({ "--o": order } as CSSProperties) : undefined);
const monthName = () => new Date().toLocaleDateString("en-AU", { month: "long" });

/* ───────────────────────── Financial health ───────────────────────── */

/** Score change over about the last month, from the stored daily history. */
export function scoreDelta(score: MaalScore | null): number | null {
  if (!score?.hasData || score.history.length < 2) return null;
  const cutoff = Date.now() - 31 * 86400000;
  const base = score.history.find((h) => new Date(h.at).getTime() >= cutoff) ?? score.history[0];
  const d = Math.round(score.score) - Math.round(Number(base.value) || 0);
  return d;
}

/**
 * Financial health (Figma 109:31, links to page 26). The HelloMaal Score tile
 * is the selected tile; the Smart Score isn't built yet, so its tile says
 * Coming soon instead of showing a figure.
 */
export function FinancialHealthCard({ score, error, order }: { score: MaalScore | null; error?: boolean; order?: number }) {
  const delta = scoreDelta(score);
  return (
    <section className="mh-card" aria-labelledby="hp-fh-label" style={orderStyle(order)}>
      <div className="mh-card-body hp-stack hp-gap14" style={{ paddingTop: 18 }}>
        <Link to="/app/financial-health" className="hp-fh-head" id="hp-fh-label">
          <HeartPulse aria-hidden strokeWidth={1.75} />Financial health<ChevronRight aria-hidden />
        </Link>
        <div className="hp-tiles">
          <div className="hp-tile hp-tile--on">
            <span>HelloMaal Score</span>
            {score?.hasData ? (
              <>
                <span className="hp-num-l">{Math.round(score.score)}</span>
                <span className="hp-tile-sub">{score.measured < score.total ? `${score.measured} of ${score.total} parts` : "out of 100"}{delta ? ` · ${delta > 0 ? "up" : "down"} ${Math.abs(delta)}` : ""}</span>
              </>
            ) : error ? (
              <span className="hp-tile-sub">Couldn’t load right now</span>
            ) : score ? (
              <>
                <span className="hp-num-l">—</span>
                <span className="hp-tile-sub">See what’s missing</span>
              </>
            ) : <div className="mh-skel" style={{ height: 40 }} />}
          </div>
          <div className="hp-tile hp-tile--soon">
            <span className="hp-row" style={{ gap: 6 }}>Smart Score <span className="hp-badge hp-badge--quiet">Soon</span></span>
            <span className="hp-tile-soon">Coming soon</span>
            <span className="hp-tile-sub">out of 1,000</span>
          </div>
        </div>
        <Link to="/app/financial-health" className="hp-link">See your financial health <ChevronRight aria-hidden /></Link>
      </div>
    </section>
  );
}

/* ───────────────────────── Briefs ───────────────────────── */

type BriefId = "market" | "recap";
const briefDismissKey = (id: BriefId, period: string) => `maal_brief_dismissed:${id}:${period}`;
function briefDismissed(id: BriefId, period?: string) {
  if (!period) return false;
  try { return localStorage.getItem(briefDismissKey(id, period)) === "1"; } catch { return false; }
}
const shortDay = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
};

/**
 * Daily market brief / weekly recap entry card (Figma 109:31). One card shows
 * the briefs that are ready; Next moves to the other one. × hides that brief
 * for its day or week. The stories open over the page.
 */
/** `only` shows one brief on its own card (Investments stacks both, Figma 172:12501). */
export function BriefCard({ order, only }: { order?: number; only?: BriefId }) {
  const [open, setOpen] = useState<BriefId | null>(null);
  const [index, setIndex] = useState(0);
  const [dismissals, bump] = useState(0);
  const market = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 30 * 60 * 1000 });
  const recap = useQuery({ queryKey: briefKeys.recap, queryFn: getWeeklyRecap, staleTime: 10 * 60 * 1000 });

  const items = useMemo(() => {
    const out: Array<{ id: BriefId; period: string; label: string; title: string; text: string; cta: string }> = [];
    const m = market.data;
    if (only !== "recap" && m?.available && !briefDismissed("market", m.date)) {
      out.push({
        id: "market", period: m.date, label: `Daily market brief · ${shortDay(m.date)}`,
        title: "Your daily market brief is ready.",
        text: "See what moved the ASX 200 and Wall Street, how your holdings may be affected and what to watch next.",
        cta: "See market brief",
      });
    }
    const r = recap.data;
    const hasRecap = !!r && [r.netWorth, r.spending, r.cashFlow, r.goals].some((part) => part?.hasData);
    if (only !== "market" && hasRecap && r.period?.start && !briefDismissed("recap", r.period.start)) {
      out.push({
        id: "recap", period: r.period.start, label: `Weekly recap · ${r.period.label}`,
        title: "Your weekly recap is ready.",
        text: "See how your net worth, spending, cash flow and goals moved over the past seven days.",
        cta: "See weekly recap",
      });
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- dismissals re-reads what was hidden
  }, [market.data, recap.data, dismissals, only]);

  const item = items.length ? items[index % items.length] : null;
  const story = open === "market" ? <MarketBriefStory onClose={() => setOpen(null)} />
    : open === "recap" ? <WeeklyRecapStory onClose={() => setOpen(null)} /> : null;
  if (!item) return story;

  function dismiss() {
    if (!item) return;
    try { localStorage.setItem(briefDismissKey(item.id, item.period), "1"); } catch { /* ignore */ }
    bump((n) => n + 1);
  }

  return (
    <>
      <HomeCard label={item.label} icon={Newspaper} labelId={`hp-brief-label${only ? `-${only}` : ""}`} order={order}
        actions={<button type="button" className="hp-iconbtn" onClick={dismiss} aria-label={`Hide ${item.id === "market" ? "today’s market brief" : "this week’s recap"}`}><X aria-hidden /></button>}>
        <p className="hp-brief-title">{item.title}</p>
        <p className="hp-brief-text">{item.text}</p>
        <div className="hp-brief-foot">
          {items.length > 1 && <button type="button" className="hp-link hp-link--u" onClick={() => setIndex((i) => i + 1)}>Next</button>}
          <button type="button" className="hp-btn" aria-haspopup="dialog" onClick={() => setOpen(item.id)}>{item.cta}</button>
        </div>
      </HomeCard>
      {story}
    </>
  );
}

/* ───────────────────────── HelloMaal Score promo (Forest) ───────────────────────── */

export function ScorePromoCard({ order }: { order?: number }) {
  const dismissed = useCardDismissed("scorePromo");
  if (dismissed) return null;
  return (
    <section className="mh-card hp-forest" aria-labelledby="hp-promo-title" style={orderStyle(order)}>
      <img src={guilloche} alt="" aria-hidden className="hp-guilloche" />
      <div className="mh-card-head">
        <span className="mh-card-label"><Gauge className="hp-label-icon" aria-hidden strokeWidth={1.75} />HelloMaal Score</span>
        <span className="hp-spacer" />
        <button type="button" className="hp-iconbtn" onClick={() => dismissCard("scorePromo")} aria-label="Hide this card"><X aria-hidden /></button>
      </div>
      <div className="mh-card-body">
        <h3 id="hp-promo-title">See how you’re tracking</h3>
        <p>One score across savings, debt, super, wealth and protection, with steps to lift it.</p>
        <Link to="/app" search={{ tab: "ask" }} className="hp-btn">Check my score</Link>
      </div>
    </section>
  );
}

/* ───────────────────────── Set up your account ───────────────────────── */

type SetupTask = { id: string; label: string; to: string; search?: Record<string, string>; hash?: string; icon: typeof Bell; done: boolean };

function useSetupTasks(state: { hasAccounts: boolean; hasBudget: boolean; goals: number | null }) {
  const [extra, setExtra] = useState<{ asked: boolean; notifications: boolean; invited: boolean; will: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([
      getUsage().catch(() => null),
      getNotificationPrefs().catch(() => null),
      getReferrals().catch(() => null),
      getWill().catch(() => null),
    ]).then(([usage, prefs, refs, will]) => {
      if (!live) return;
      setExtra({
        asked: (usage?.features?.advisor_messages?.used ?? 0) > 0,
        notifications: !!prefs?.daily_digest,
        invited: (refs?.signedUp ?? 0) > 0,
        will: !!will?.will && will.will.status !== "draft",
      });
    });
    return () => { live = false; };
  }, []);
  if (!extra || state.goals === null) return null;
  const tasks: SetupTask[] = [
    { id: "accounts", label: "Add your accounts", to: "/app/accounts/connect", icon: Landmark, done: state.hasAccounts },
    { id: "budget", label: "Set a monthly budget", to: "/app/spending/budget", icon: Calculator, done: state.hasBudget },
    { id: "goal", label: "Add your first goal", to: "/app/goals", icon: Target, done: state.goals > 0 },
    { id: "will", label: "Create your will", to: "/app/services/estate-planning", icon: ScrollText, done: extra.will },
    { id: "ask", label: "Ask HelloMaal a question", to: "/app/advisor", icon: Sparkles, done: extra.asked },
    { id: "notifications", label: "Turn on notifications", to: "/app/settings/notifications", icon: Bell, done: extra.notifications },
    { id: "invite", label: "Invite a friend", to: "/app/settings/refer", icon: Gift, done: extra.invited },
  ];
  return tasks;
}

/** Set up your account (Figma 109:31): progress, what's left, and what's done. */
export function SetupCard({ hasAccounts, hasBudget, goals, order }: { hasAccounts: boolean; hasBudget: boolean; goals: number | null; order?: number }) {
  const tasks = useSetupTasks({ hasAccounts, hasBudget, goals });
  const [showDone, setShowDone] = useState(false);
  const doneId = useId();
  if (!tasks) return null;
  const done = tasks.filter((t) => t.done);
  const left = tasks.filter((t) => !t.done);
  if (!left.length) return null;
  const row = (t: SetupTask) => (
    <li key={t.id}>
      {t.done ? (
        <span className="hp-list-row hp-list-row--done"><CircleCheck aria-hidden /> {t.label}<span className="sr-only"> (done)</span></span>
      ) : (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        <Link to={t.to} search={t.search as any} hash={t.hash} className="hp-list-row"><t.icon aria-hidden strokeWidth={1.75} /> {t.label}<ChevronRight aria-hidden /></Link>
      )}
    </li>
  );
  return (
    <HomeCard label="Set up your account" labelId="hp-setup-label" order={order}>
      <div className="hp-row" style={{ gap: 12, marginBottom: 14 }}>
        <div className="hp-bar hp-bar--6" role="progressbar" aria-valuemin={0} aria-valuemax={tasks.length} aria-valuenow={done.length}
          aria-label="Setup progress"><i style={{ width: `${(done.length / tasks.length) * 100}%` }} /></div>
        <span className="hp-small hp-muted" style={{ whiteSpace: "nowrap" }}>{done.length} of {tasks.length}</span>
      </div>
      <ul className="hp-list">{left.map(row)}</ul>
      {done.length > 0 && (
        <>
          <button type="button" className="hp-completed" aria-expanded={showDone} aria-controls={doneId} onClick={() => setShowDone((s) => !s)}>
            <CircleCheck aria-hidden /> Completed ({done.length}) <ChevronDown aria-hidden />
          </button>
          {showDone && <ul className="hp-list" id={doneId}>{done.map(row)}</ul>}
        </>
      )}
    </HomeCard>
  );
}

/* ───────────────────────── Budget ───────────────────────── */


/** Budget in <month> (Figma 109:31): left to spend, progress, days left, Edit budget. */
export function BudgetCard({ budget, loading, error, order }: {
  budget: HomeBudgetSummary | null;
  loading: boolean;
  error?: boolean;
  order?: number;
}) {
  const privacy = usePrivacy();
  const now = new Date();
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  const month = monthName();
  const over = budget ? budget.used > budget.budget : false;
  const left = budget ? budget.budget - budget.used : 0;
  const pct = budget && budget.budget > 0 ? Math.min(100, (budget.used / budget.budget) * 100) : 0;
  return (
    <HomeCard label={`Budget in ${month}`} to="/app/spending/budget" labelId="hp-budget-label" order={order}
      actions={budget ? <AskSparkButton label="Ask HelloMaal about your budget" question={`How is my ${month} budget tracking, and where could I trim?`} /> : undefined}>
      {loading ? (
        <div className="mh-skel" style={{ height: 96 }} aria-label="Loading budget" />
      ) : error ? (
        <p className="hp-muted m-0">Your budget couldn’t load right now.</p>
      ) : budget ? (
        <div className="hp-stack hp-gap10">
          <div className="hp-row">
            <span className="hp-muted">{over ? "Over budget" : "Left to spend"}</span>
            <span className="hp-spacer" />
            <span className="hp-num-m mh-amount" style={over ? { color: "var(--mh-bad)" } : undefined}>{aud(Math.abs(left))}</span>
          </div>
          <div className="hp-bar" data-over={over || undefined} aria-hidden><i style={{ width: `${pct}%` }} /></div>
          <div className="hp-row hp-small hp-muted">
            <span>{privacy ? (budget.upcoming > 0 ? "Spent and upcoming" : "Spent so far") : <>{budget.upcoming > 0 ? "Spent and upcoming" : "Spent"} <span className="mh-amount">{aud(budget.used)}</span> of <span className="mh-amount">{aud(budget.budget)}</span></>}</span>
            <span className="hp-spacer" />
            <span>{daysLeft === 1 ? "1 day left" : `${daysLeft} days left`}</span>
          </div>
          <Link to="/app/spending/budget" search={{ setup: 1 }} className="hp-btn hp-btn--block" style={{ marginTop: 6 }}>Edit budget</Link>
        </div>
      ) : (
        <div className="hp-empty">
          <p>Set a monthly budget to see how your spending tracks against it.</p>
          <Link to="/app/spending/budget" className="hp-btn">Set a budget</Link>
        </div>
      )}
    </HomeCard>
  );
}

/* ───────────────────────── Goals ───────────────────────── */

function goalIcon(category?: string | null) {
  const c = String(category || "").toLowerCase();
  if (c.includes("emergency")) return Shield;
  if (c.includes("home") || c.includes("house")) return HousePlus;
  if (c.includes("travel") || c.includes("holiday")) return Flag;
  if (c.includes("retire")) return Sprout;
  if (c.includes("debt")) return HandCoins;
  if (c.includes("educat")) return GraduationCap;
  if (c.includes("invest")) return TrendingUp;
  if (c.includes("save")) return PiggyBank;
  return Target;
}

/** Goals (Figma 109:31): the three newest goals with progress and pace. */
export function GoalsCard({ goals, error, order }: { goals: HomeGoal[] | null; error?: boolean; order?: number }) {
  const shown = (goals ?? []).slice(0, 3);
  return (
    <section className="mh-card" aria-labelledby="hp-goals-label" style={orderStyle(order)}>
      <div className="mh-card-body hp-stack hp-gap14">
        <div className="hp-row">
          <h2 className="hp-title" id="hp-goals-label">Goals</h2>
          <span className="hp-spacer" />
          {shown.length > 0 && <Link to="/app/goals" className="hp-link">See all <ChevronRight aria-hidden /></Link>}
        </div>
        {error ? (
          <p className="hp-muted m-0">Your goals couldn’t load right now.</p>
        ) : goals === null ? (
          <div className="mh-skel" style={{ height: 120 }} />
        ) : shown.length === 0 ? (
          <div className="hp-empty">
            <p>Pick something to work towards, like an emergency fund or a home deposit, and track your progress here.</p>
            <Link to="/app/goals" search={{ new: 1 }} className="hp-btn">Add a goal</Link>
          </div>
        ) : shown.map((g) => {
          // Same status as the Goals page (shared/goals.mjs, tested).
          const status = goalStatus(g);
          const target = Number(g.target_amount) || 0;
          const pace = {
            pct: target > 0 ? Math.max(0, Math.min(100, Math.round(((Number(g.current_amount) || 0) / target) * 100))) : 0,
            reached: status.key === "reached", behind: status.key === "behind",
          };
          const Icon = goalIcon(g.category);
          return (
            <Link key={g.id} to="/app/goals" search={{ goal: String(g.id) }} className="hp-goal">
              <span className="hp-goal-tile"><Icon aria-hidden strokeWidth={1.75} /></span>
              <span className="hp-goal-main">
                <span className="hp-goal-name">
                  <span>{g.name}</span>
                  {pace.reached ? <span className="hp-behind"><CircleCheck aria-hidden />Reached</span>
                    : pace.behind ? <span className="hp-behind"><Clock aria-hidden />{isPastDue(g) ? "Overdue" : "Behind"}</span>
                    : status.key === "missing" ? <span className="hp-behind">Account removed</span> : null}
                </span>
                <span className="hp-bar hp-bar--6" aria-hidden><i style={{ width: `${pace.pct}%` }} /></span>
                <span className="hp-small hp-muted">
                  <span className="mh-amount">{aud(Number(g.current_amount) || 0)}</span> of <span className="mh-amount">{aud(Number(g.target_amount) || 0)}</span>
                </span>
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/* ───────────────────────── Credit score (Coming soon) ───────────────────────── */

const BANDS = ["Weak", "Fair", "Good", "Very good", "Excellent"];
const BAND_FILL = ["var(--mh-heat-1)", "var(--mh-heat-2)", "var(--mh-heat-3)", "var(--mh-heat-4)", "var(--mh-accent)"];

export function CreditScoreCard({ order }: { order?: number }) {
  return (
    <HomeCard label="Credit score" labelId="hp-credit-label" order={order}>
      <div className="hp-row" style={{ flexWrap: "wrap" }}>
        <span className="hp-strong">Track your credit score</span>
        <span className="hp-badge hp-badge--quiet">Coming soon</span>
      </div>
      <p className="hp-small hp-muted" style={{ margin: "8px 0 0" }}>See your score and what moves it, all in one place.</p>
      <div className="hp-scale" aria-hidden>
        {BANDS.map((b, i) => <span key={b}><i style={{ background: BAND_FILL[i] }} />{b}</span>)}
      </div>
    </HomeCard>
  );
}

/* ───────────────────────── Market watch ───────────────────────── */

type Idx = { symbol: string; name: string; price: number | null; changePercent: number | null; series: number[] };

/** ASX trading hours (10:00 to 16:00 Sydney time, weekdays). Public holidays aren't known here. */
function asxOpen(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const mins = Number(get("hour")) * 60 + Number(get("minute"));
  return !["Sat", "Sun"].includes(get("weekday")) && mins >= 600 && mins < 960;
}

function Spark({ values, down }: { values: number[]; down: boolean }) {
  const gid = useId().replace(/:/g, "");
  if (values.length < 2) return <svg className="spark" aria-hidden />;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 4 + (1 - (v - min) / span) * 32]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const colour = down ? "var(--mh-bad)" : "var(--mh-accent)";
  return (
    <svg className="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={`hp-sp-${gid}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={colour} stopOpacity={down ? 0.16 : 0.12} />
          <stop offset="1" stopColor={colour} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,40 L0,40 Z`} fill={`url(#hp-sp-${gid})`} />
      <path d={line} fill="none" stroke={colour} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Market watch (Figma 109:31): four indices with sparklines. Public figures, so nothing blurs. */
export function MarketWatchCard({ order }: { order?: number }) {
  const brief = useQuery({ queryKey: briefKeys.market, queryFn: getMarketBrief, staleTime: 30 * 60 * 1000 });
  const [fallback, setFallback] = useState<Idx[] | null>(null);
  const [failed, setFailed] = useState(false);
  const fromBrief: Idx[] = (brief.data?.indices ?? [])
    .filter((i) => i.price != null)
    .map((i) => ({ symbol: i.symbol, name: i.label, price: i.price, changePercent: i.changePercent, series: i.series ?? [] }));
  const needFallback = !brief.isLoading && fromBrief.length === 0;
  useEffect(() => {
    if (!needFallback || fallback || failed) return;
    getMarketIndices()
      .then((r: unknown) => setFallback((Array.isArray(r) ? r : [])
        .filter((x: any) => x && x.price != null)
        .map((x: any) => ({ symbol: x.symbol, name: x.name, price: Number(x.price), changePercent: Number(x.changePercent), series: [] }))))
      .catch(() => setFailed(true));
  }, [needFallback, fallback, failed]);
  const items = (fromBrief.length ? fromBrief : fallback ?? []).slice(0, 4);
  const open = asxOpen();
  const asAt = brief.data?.date ? new Date(`${brief.data.date.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" }) : "";

  return (
    <HomeCard label="Market watch" to="/app/invest/market-watch" labelId="hp-mkt-label" order={order}
      actions={<AskSparkButton label="Ask HelloMaal about today’s markets" question="What's moving markets today and does any of it matter for my portfolio?" />}>
      {brief.isLoading || (needFallback && !fallback && !failed) ? (
        <div className="mh-skel" style={{ height: 96 }} />
      ) : items.length === 0 ? (
        <p className="hp-muted hp-small m-0">Market data isn’t available right now. Check back shortly.</p>
      ) : (
        <>
          <div className="hp-mkt-sub">
            <span>{open ? "Live" : "At close"}{asAt ? ` · ${asAt}` : ""}</span>
            <span className="hp-spacer" />
            {open ? <Sun aria-hidden /> : <Moon aria-hidden />}<span>{open ? "Markets open" : "Markets closed"}</span>
          </div>
          <ul className="hp-mkt list-none m-0 p-0">
            {items.map((i) => {
              const down = (i.changePercent ?? 0) < 0;
              return (
                <li key={i.symbol} className="hp-mkt-item">
                  <Spark values={i.series} down={down} />
                  <span className="hp-small hp-strong" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.name}</span>
                  <span className="hp-row">
                    <span className="hp-small hp-muted" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {i.price == null ? "—" : Number(i.price).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <span className="hp-spacer" />
                    {i.changePercent != null && (
                      <span className="hp-change" data-tone={down ? "down" : "up"}>
                        {down ? <TrendingDown aria-hidden /> : <TrendingUp aria-hidden />}{down ? "−" : "+"}{Math.abs(i.changePercent).toFixed(2)}%
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </HomeCard>
  );
}
