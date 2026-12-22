// Financial health (/app/financial-health, Figma page 26 "Financial health"):
// overview 333:4557 (HelloMaal Score, Smart Score, Action plan, Financial
// profile), Score factors 334:5357 (?part=), all steps 325:31 with tabs
// (?view=steps&tab=), step panel 328:711 (?step=), How the score works
// 337:5662, locked 339:6591, Smart Score states 339:8735; mobile frames
// 554:72633 and 583:224660… (same components, one column).
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeft, Ban, CalendarCheck2, ChevronDown, ChevronRight, CircleCheck, CircleDashed, CircleUserRound, Clock3, Gauge, Hourglass,
  Info, Landmark, ListChecks, RefreshCw, Sparkles, TrendingDown, TrendingUp, UserRound, X,
} from "lucide-react";
import { easeOut } from "../../../../../shared/motion.mjs";
import { usePlayOnce } from "@/components/maal/motion/usePlayOnce";
import { openAdvisorPopup } from "@/components/maal/ai/api";
import { openAddAccount } from "@/components/maal/accounts/api";
import { refreshRecommendationActions, type RecommendationAction } from "@/lib/recommendation-actions.functions";
import "@/components/maal/home/home.css";
import "@/components/maal/home/home-page.css";
import "./health.css";
import {
  SECTION_LABELS, doneSteps, historyPoints, openSteps, shortDate, updatedLabel, useHealth, type HealthData, type Part, type PartCheck,
} from "./api";
import { askAboutStep, StepPanel, useStepActions, type StepActions } from "./StepPanel";
import { FH_TOASTER, FhDialog, HealthToaster, PART_ICONS, SegBar, StepCard, maskMoney } from "./ui";

export type HealthView = "overview" | "steps";
export type StepTab = "todo" | "progress" | "done" | "dismissed";
const TABS: { key: StepTab; label: string }[] = [
  { key: "todo", label: "To do" }, { key: "progress", label: "In progress" }, { key: "done", label: "Done" }, { key: "dismissed", label: "Dismissed" },
];
/** Set once this browser has shown the score reveal; later visits show the score straight away. */
const REVEAL_KEY = "maal.score.revealed";
const BANNER_KEY = "maal.health.profileBanner";

type PartKey = "savings" | "debt" | "super" | "wealth" | "protection";
type Search = { view?: "steps"; part?: PartKey; step?: string; tab?: StepTab };

export function HealthFootnote({ steps }: { steps?: boolean }) {
  return (
    <p className="fh-footnote">
      {steps
        ? "Steps come from your HelloMaal Score and the details you’ve added. They are general information for educational purposes only and do not consider your objectives, financial situation or needs."
        : "Your HelloMaal Score comes from the details you’ve added. It isn’t a credit score. It is general information for educational purposes only and does not consider your objectives, financial situation or needs."}
    </p>
  );
}

export function HealthPage({ view, part, stepId, tab }: { view: HealthView; part?: string; stepId?: string; tab: StepTab }) {
  const { data, error, busy, reload, patchStep } = useHealth();
  const navigate = useNavigate();
  const go = (s: Search, replace = false) => navigate({ to: "/app/financial-health", search: s, replace });
  const here: Search = { ...(view === "steps" ? { view: "steps" as const, tab } : {}), ...(part ? { part: part as PartKey } : {}) };
  const openStep = (id: string | undefined) => go({ ...here, ...(id ? { step: id } : {}) }, true);
  const actions = useStepActions({ onChange: patchStep, onReload: () => void reload() });
  const [refreshing, setRefreshing] = useState(false);

  const step = stepId && data ? data.steps.find((s) => s.id === stepId) ?? null : null;

  async function refreshPlan() {
    setRefreshing(true);
    try { await refreshRecommendationActions(); await reload(); toast("Your plan is up to date", { toasterId: FH_TOASTER, icon: <RefreshCw aria-hidden /> }); }
    catch (e) { toast(e instanceof Error ? e.message : "We couldn’t refresh your plan.", { toasterId: FH_TOASTER }); }
    finally { setRefreshing(false); }
  }
  async function start(s: RecommendationAction) {
    openStep(s.id);
    await actions.start(s);
  }

  const ask = view === "steps"
    ? { label: "Ask about my plan", q: "Which of my steps to consider would make the biggest difference, and why?" }
    : { label: "Ask about my health", q: "Can you explain my HelloMaal Score and what would lift it the most?" };
  const header = (
    <div className="fh-head">
      <p className="fh-lede">{view === "steps" ? "Action plan · Steps to consider, ranked by how much they could lift your score and how soon they matter." : "Your HelloMaal Score and a prioritised action roadmap, with your Smart Score and financial profile."}</p>
      <div className="fh-head-actions">
        <button type="button" className="hp-btn" onClick={() => openAdvisorPopup({ question: ask.q })}>{ask.label}</button>
        <button type="button" className="hp-btn" onClick={() => void refreshPlan()} disabled={refreshing || !data} aria-busy={refreshing || undefined}>
          {refreshing ? "Refreshing…" : "Refresh plan"}
        </button>
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (error && !data) {
    body = <div className="mh-card fh-pad"><p className="fh-muted">{error} <button type="button" className="hp-link hp-link--u" onClick={() => void reload()}>Try again</button></p></div>;
  } else if (!data) {
    body = <Calculating />;
  } else if (!data.score.started) {
    body = <Locked />;
  } else if (!data.score.hasData && !part && view !== "steps") {
    body = <NotYet data={data} onPart={(p) => go({ part: p as PartKey })} onSteps={() => go({ view: "steps" })} />;
  } else if (view === "steps") {
    body = <StepsView data={data} tab={tab} onTab={(t) => go({ view: "steps", tab: t }, true)} onOpen={openStep} onStart={start} actions={actions} />;
  } else if (part) {
    body = <FactorsView data={data} part={part} onPart={(p) => go({ part: p as PartKey }, true)} onBack={() => go({})} onOpen={openStep} actions={actions} onSaved={() => void reload()} />;
  } else {
    body = <Overview data={data} onPart={(p) => go({ part: p as PartKey })} onOpen={openStep} onStart={start} actions={actions} />;
  }

  return (
    <div className="mh hp fh" aria-busy={busy || undefined}>
      <div className="mh-page">
        <h1 className="sr-only">Financial health</h1>
        {header}
        {body}
        <HealthFootnote steps={view === "steps"} />
      </div>
      {data && <StepPanel step={step} updatedAt={data.updated_at} onClose={() => openStep(undefined)} actions={actions} />}
      {actions.dialog}
      <HealthToaster />
    </div>
  );
}

/** Parts that count, with their score known to be a number. */
const measuredParts = (parts: Part[]) => parts.flatMap((p) => (p.score === null ? [] : [{ ...p, score: p.score }]));

/* ───────────────────────── States ───────────────────────── */

function Calculating() {
  return (
    <div className="fh-stack" aria-label="Working out your financial health">
      <div className="fh-grid"><div className="mh-card fh-skel" style={{ height: 230 }} /><div className="mh-card fh-skel" style={{ height: 230 }} /></div>
      <div className="mh-card fh-skel" style={{ height: 180 }} />
      <p className="fh-muted fh-center">Working out your score and steps…</p>
    </div>
  );
}

function Locked() {
  return (
    <section className="mh-card fh-locked" aria-labelledby="fh-locked-h">
      <span className="fh-tile fh-tile--lg"><Landmark aria-hidden /></span>
      <h2 id="fh-locked-h" className="fh-serif">Add an account to see your financial health</h2>
      <p className="fh-muted">Your HelloMaal Score and steps to consider are built from your accounts and financial profile. Add your accounts or your details to get started.</p>
      <div className="fh-row-btns">
        <Link to="/app/settings/financial-profile" className="hp-btn">Add my details</Link>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => openAddAccount()}>Add an account</button>
      </div>
    </section>
  );
}

/** Some details are in, but not enough for a score: say exactly what's missing. */
function NotYet({ data, onPart, onSteps }: { data: HealthData; onPart: (p: string) => void; onSteps: () => void }) {
  const need = new Map(data.score.needs.map((n) => [n.key, n.add]));
  return (
    <div className="fh-stack fh-gap-lg">
    <PreviousNote data={data} />
    <section className="mh-card fh-pad fh-notyet" aria-labelledby="fh-notyet-h">
      <h2 id="fh-notyet-h" className="fh-serif">A few details and your score is ready</h2>
      <p className="fh-muted">Your HelloMaal Score needs Liquidity, Debt-to-income and at least one other part. We leave out what we don’t know instead of guessing.</p>
      <ul className="fh-parts">
        {data.parts.map((p) => {
          const Icon = PART_ICONS[p.key] ?? Gauge;
          const add = need.get(p.key) ?? [];
          return (
            <li key={p.key}>
              <button type="button" onClick={() => onPart(p.key)}>
                <span className="fh-tile fh-tile--xs"><Icon aria-hidden /></span>
                <span className="fh-part-name">{p.label}</span>
                <span className="fh-part-weight">{p.score === null ? `Add ${add.join(" and ")}` : "Ready"}</span>
                {p.score === null ? <b className="fh-part-num fh-dim" aria-hidden>–</b> : <b className="fh-part-num">{p.score}</b>}
                <ChevronRight aria-hidden className="fh-chev" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="fh-row-btns fh-mt">
        <button type="button" className="hp-btn" onClick={onSteps}>See my steps</button>
        <button type="button" className="hp-btn hp-btn--ink" onClick={() => openAddAccount()}>Add an account</button>
      </div>
    </section>
    </div>
  );
}

const METHOD_NOTE_KEY = "maal_fh_method_v2";
/** Explains a score that moved because the way it's worked out changed. */
function PreviousNote({ data }: { data: HealthData }) {
  const { previous, score } = data.score;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(METHOD_NOTE_KEY) !== "off"; } catch { return true; } });
  if (!open || !previous) return null;
  const now = score === null ? ` Your last score was ${previous.score}.` : score === previous.score ? ` It’s still ${score}.` : ` It was ${previous.score} and is now ${score}.`;
  return (
    <div className="fh-banner" role="status">
      <Info aria-hidden />
      <div><b>We’ve improved how your score works.{now}</b><small>Your money hasn’t changed, only how we measure it. Your score history starts again from here, so you compare like with like.</small></div>
      <button type="button" className="fh-iconbtn" aria-label="Hide this message" onClick={() => { setOpen(false); try { localStorage.setItem(METHOD_NOTE_KEY, "off"); } catch { /* ignore */ } }}><X aria-hidden /></button>
    </div>
  );
}

/* ───────────────────────── Overview ───────────────────────── */

function SectionHead({ title, sub, action }: { title: string; sub: string; action?: React.ReactNode }) {
  return (
    <div className="fh-sec-head">
      <div><h2 className="fh-serif">{title}</h2><p className="fh-sec-sub">{sub}</p></div>
      {action}
    </div>
  );
}

function Overview({ data, onPart, onOpen, onStart, actions }: {
  data: HealthData; onPart: (p: string) => void; onOpen: (id: string) => void; onStart: (s: RecommendationAction) => void; actions: StepActions;
}) {
  const open = openSteps(data.steps);
  return (
    <div className="fh-stack fh-gap-lg">
      <PreviousNote data={data} />
      <section aria-labelledby="fh-score-h">
        <SectionHead title="HelloMaal Score" sub="Five parts of your finances, weighted into one score out of 100." />
        <span id="fh-score-h" className="sr-only">HelloMaal Score</span>
        <div className="fh-grid">
          <ScoreCard data={data} onPart={onPart} />
          <HistoryCard history={data.score.history} />
        </div>
      </section>
      <section aria-labelledby="fh-smart-h">
        <SectionHead title="Smart Score" sub="A separate check of how your cash flow might look to a lender." />
        <SmartScoreCard />
      </section>
      <section aria-labelledby="fh-plan-h">
        <SectionHead title="Action plan" sub={open.length ? `${open.length} ${open.length === 1 ? "step" : "steps"} to consider, ranked by how much they could lift your score and how soon they matter.` : "Steps to consider, ranked by how much they could lift your score and how soon they matter."}
          action={<Link to="/app/financial-health" search={{ view: "steps" }} className="hp-link">See all steps <ChevronRight aria-hidden /></Link>} />
        <h2 id="fh-plan-h" className="sr-only">Action plan</h2>
        <div className="fh-grid">
          <div className="fh-main">
            {open.length ? (
              <ol className="fh-steps">
                {open.slice(0, 3).map((s, i) => (
                  <StepCard key={s.id} step={s} index={i} top={i === 0} onOpen={() => onOpen(s.id)} onStart={() => onStart(s)} onMenu={(a) => actions.menu(s, a)} />
                ))}
              </ol>
            ) : <AllDone data={data} />}
          </div>
          <div className="fh-side">
            <RecentlyDone data={data} />
            <HowRanked />
          </div>
        </div>
      </section>
      <section aria-labelledby="fh-profile-h">
        <SectionHead title="Financial profile" sub="What your score and steps are based on." />
        <h2 id="fh-profile-h" className="sr-only">Financial profile</h2>
        <ProfileCards data={data} />
      </section>
    </div>
  );
}

function ScoreCard({ data, onPart }: { data: HealthData; onPart: (p: string) => void }) {
  const [how, setHow] = useState(false);
  const s = data.score;
  const value = Math.round(s.score ?? 0);
  const [first] = useState(() => { try { return !localStorage.getItem(REVEAL_KEY); } catch { return false; } });
  const [ref, t] = usePlayOnce<HTMLElement>(2.1, first);
  useEffect(() => { try { localStorage.setItem(REVEAL_KEY, "1"); } catch { /* private mode */ } }, []);
  const partIn = (i: number) => easeOut(t, 0.7 + i * 0.12, 1.5 + i * 0.12);
  const change = s.change;
  const best = measuredParts(data.parts).sort((a, b) => b.score - a.score)[0];
  const low = data.parts.filter((p) => p.lift && p.key !== best?.key).sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0)).slice(0, 2);
  const missing = data.parts.filter((p) => p.score === null);
  const summary = [
    best ? `Your strongest part is ${best.label.toLowerCase()} at ${best.score}.` : "",
    s.capped ? `Your score is held at ${value} until you have two weeks of expenses within reach.`
      : low.length ? `${low.map((p) => p.label).join(" and ")} ${low.length === 1 ? "has" : "have"} the most room to lift your score.` : "",
    missing.length ? `${missing.map((p) => p.label).join(" and ")} ${missing.length === 1 ? "isn’t" : "aren’t"} included yet.` : "",
  ].filter(Boolean).join(" ");
  const why = change?.why;
  return (
    <section ref={ref} className="mh-card fh-pad fh-score" aria-labelledby="fh-score-label">
      <div className="fh-score-left">
        <p className="fh-label" id="fh-score-label">HelloMaal Score
          <button type="button" className="fh-info" aria-label="How your HelloMaal Score works" onClick={() => setHow(true)}><Info aria-hidden /></button>
        </p>
        <p className="fh-big"><span className="sr-only">{value}</span><span className="fh-num-xl" aria-hidden>{Math.round(value * easeOut(t, 0.1, 1.4))}</span><span className="fh-of">out of 100</span></p>
        <div className="fh-chips">
          {change && change.delta !== 0 && (
            <span className="fh-chip fh-chip--lift">{change.delta > 0 ? <TrendingUp aria-hidden /> : <TrendingDown aria-hidden />}{change.delta > 0 ? "Up" : "Down"} {Math.abs(change.delta)} since {shortDate(change.since)}</span>
          )}
          {s.measured < s.total && <span className="fh-chip">Based on {s.measured} of {s.total} parts</span>}
        </div>
        {change && change.delta !== 0 && why && (
          <p className="fh-fine">{why.added ? `${why.label} is now part of your score.` : why.removed ? `${why.label} is no longer included, because a detail is missing.`
            : `Mostly ${why.label.toLowerCase()}, ${(why.delta ?? 0) > 0 ? "up" : "down"} ${Math.abs(why.delta ?? 0)}.`}</p>
        )}
        {summary && <p className="fh-summary"><Sparkles aria-hidden />{summary}</p>}
      </div>
      <ul className="fh-parts">
        {data.parts.map((p, i) => {
          const Icon = PART_ICONS[p.key] ?? Gauge;
          return (
            <li key={p.key}>
              <button type="button" onClick={() => onPart(p.key)} aria-label={`${p.label}: ${p.score === null ? "not included yet" : `${p.score} out of 100`}, ${Math.round(p.weight * 100)}% weight. See factors`}>
                <span className="fh-tile fh-tile--xs"><Icon aria-hidden /></span>
                <span className="fh-part-name">{p.label}</span>
                {p.score !== null && <span className="fh-part-weight">{Math.round(p.weight * 100)}% weight</span>}
                {p.score === null ? <span className="fh-part-num fh-part-out">Not included yet</span> : <b className="fh-part-num">{Math.round(p.score * partIn(i))}</b>}
                <ChevronRight aria-hidden className="fh-chev" />
                <span className="hp-bar hp-bar--6 fh-part-bar" aria-hidden><i style={{ width: `${(p.score ?? 0) * partIn(i)}%` }} /></span>
              </button>
            </li>
          );
        })}
      </ul>
      <HowScoreWorks open={how} onOpenChange={setHow} />
    </section>
  );
}

function HistoryCard({ history }: { history: HealthData["score"]["history"] }) {
  const [by, setBy] = useState<"week" | "month">("week");
  const points = useMemo(() => historyPoints(history, by), [history, by]);
  const max = points.length ? points[points.length - 1].at : null;
  return (
    <section className="mh-card fh-pad fh-history" aria-labelledby="fh-hist-label">
      <div className="fh-card-top">
        <p className="fh-label" id="fh-hist-label">Score history</p>
        <div className="hp-seg" role="group" aria-label="Group score history by">
          <button type="button" aria-pressed={by === "week"} onClick={() => setBy("week")}>Weekly</button>
          <button type="button" aria-pressed={by === "month"} onClick={() => setBy("month")}>Monthly</button>
        </div>
      </div>
      {points.length < 2 ? (
        <p className="fh-muted">Your score history builds up {by === "week" ? "week by week" : "month by month"} as HelloMaal records your score.</p>
      ) : (
        <ul className="hp-history fh-bars" aria-label={`HelloMaal Score by ${by}`}>
          {points.map((p) => {
            const v = Math.max(0, Math.min(100, Math.round(Number(p.value) || 0)));
            const label = by === "week" ? shortDate(p.at) : new Date(p.at).toLocaleDateString("en-AU", { month: "short" });
            return (
              <li key={p.at} className="hp-history-col" data-last={p.at === max ? "" : undefined}>
                <span className="hp-history-bar" aria-hidden><i style={{ height: `${v}%` }} /></span>
                <b aria-label={`${label}: ${v}`}>{v}</b>
                <span>{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Smart Score: not built yet, so it says Coming soon and shows what it will check. */
function SmartScoreCard() {
  const checks = [
    { label: "Income regularity", body: "How steady your pay is" },
    { label: "Left after bills", body: "What’s left each month" },
    { label: "Overdrawn or dishonoured", body: "Missed or bounced payments" },
    { label: "Buy now, pay later", body: "Repayments in progress" },
  ];
  return (
    <section className="mh-card fh-pad fh-smart" aria-labelledby="fh-smart-h">
      <div className="fh-smart-left">
        <p className="fh-label" id="fh-smart-h">Smart Score <span className="hp-badge hp-badge--quiet">Coming soon</span></p>
        <p className="fh-big"><span className="fh-num-xl fh-dim" aria-label="Not available yet">– –</span><span className="fh-of">out of 1,000</span></p>
        <p className="fh-muted">It will look only at your bank transactions, so it measures different things from your HelloMaal Score.</p>
      </div>
      <ul className="fh-smart-tiles" aria-label="What the Smart Score will check">
        {checks.map((c) => (
          <li key={c.label}><span>{c.label}</span><b>Coming soon</b><small>{c.body}</small></li>
        ))}
      </ul>
      <p className="fh-fine fh-smart-foot">Not a credit score. Lenders use their own checks.</p>
    </section>
  );
}

function AllDone({ data }: { data: HealthData }) {
  const done = doneSteps(data.steps).length;
  return (
    <div className="mh-card fh-pad fh-alldone">
      <span className="fh-tile fh-tile--lg"><CalendarCheck2 aria-hidden /></span>
      <h3 className="fh-h3">You’re all caught up</h3>
      <p className="fh-muted">{done ? `You’ve done ${done} ${done === 1 ? "step" : "steps"}. ` : ""}HelloMaal adds new steps as your accounts and profile change.</p>
    </div>
  );
}

function RecentlyDone({ data }: { data: HealthData }) {
  const done = doneSteps(data.steps).slice(0, 2);
  return (
    <section className="mh-card fh-pad" aria-labelledby="fh-recent-h">
      <h3 id="fh-recent-h" className="fh-h3">Recently done</h3>
      {done.length ? (
        <ul className="fh-done">
          {done.map((s) => (
            <li key={s.id}><span className="fh-tile fh-tile--sm fh-tile--done"><CircleCheck aria-hidden /></span>
              <div><b>{s.title}</b><small>Done {shortDate(s.implemented_at)}{s.outcomes.some((o) => o.target_met) ? " · Target met" : ""}</small></div></li>
          ))}
        </ul>
      ) : <p className="fh-muted fh-mt">Steps you finish show here.</p>}
      <Link to="/app/financial-health" search={{ view: "steps", tab: "done" }} className="hp-link fh-mt">See all done <ChevronRight aria-hidden /></Link>
    </section>
  );
}

function HowRanked() {
  const rows = [
    { icon: TrendingUp, t: "Impact", b: "How much it could lift your score" },
    { icon: CalendarCheck2, t: "Urgency", b: "Deadlines such as the 30 June caps" },
    { icon: CircleCheck, t: "Confidence", b: "How complete your data is for this step" },
    { icon: Hourglass, t: "Effort", b: "Roughly how long it takes" },
  ];
  return (
    <section className="mh-card fh-pad" aria-labelledby="fh-ranked-h">
      <h3 id="fh-ranked-h" className="fh-h3">How steps are ranked</h3>
      <ul className="fh-ranked">
        {rows.map((r) => <li key={r.t}><span className="fh-tile fh-tile--sm"><r.icon aria-hidden /></span><div><b>{r.t}</b><small>{r.b}</small></div></li>)}
      </ul>
      <p className="fh-fine">“Up to +N points” is how far your score would move if you reached the step’s target and nothing else changed. Marking a step done doesn’t add points. Your real figures do.</p>
    </section>
  );
}

function ProfileCards({ data }: { data: HealthData }) {
  const [acc, setAcc] = useState<{ count: number; names: string[] } | null>(null);
  const [name, setName] = useState<string>("");
  useEffect(() => {
    let live = true;
    import("@/components/maal/home/useHomeData").then((m) => m.loadAccounts()).then((r) => {
      if (!live) return;
      // Banks, super funds and lenders by name; investments as one group.
      const names = [...new Set(r.accounts.filter((a) => a.kind !== "investment" && a.kind !== "other" && a.kind !== "property")
        .map((a) => a.institution || a.name).filter(Boolean) as string[])];
      if (r.accounts.some((a) => a.kind === "investment")) names.push("your investments");
      setAcc({ count: r.accounts.length, names });
    }).catch(() => live && setAcc({ count: 0, names: [] }));
    fetch("/api/v1/profile", { credentials: "include" }).then((r) => r.json()).then((p) => live && setName(p.legal_name || p.display_name || "")).catch(() => {});
    return () => { live = false; };
  }, []);
  const p = data.profile;
  const missing = p.missing.map((k) => SECTION_LABELS[k] ?? k);
  const list = acc ? (acc.names.length > 3 ? `${acc.names.slice(0, 3).join(", ")} and ${acc.names.length - 3} more` : acc.names.join(", ")) : "";
  return (
    <div className="fh-pgrid">
      <section className="mh-card fh-pad fh-pcard2">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><Landmark aria-hidden /></span>Accounts</h3>
        {acc ? <><p className="fh-pbig">{acc.count} {acc.count === 1 ? "account" : "accounts"} added</p><p className="fh-muted">{list || "Add your bank, super and other accounts."}</p></>
          : <div className="mh-skel" style={{ height: 40 }} />}
        <Link to="/app/accounts" className="hp-link fh-push">Manage accounts <ChevronRight aria-hidden /></Link>
      </section>
      <section className="mh-card fh-pad fh-pcard2">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><ListChecks aria-hidden /></span>Profile completeness</h3>
        <p className="fh-pbig">{p.completed} of {p.total} sections</p>
        <p className="fh-muted">{missing.length ? `${missing.length > 2 ? `${missing.slice(0, 2).join(", ")} and ${missing.length - 2} more` : missing.join(" and ")} left to fill in` : "Every section is filled in"}</p>
        <span className="hp-bar fh-mt" role="img" aria-label={`${p.completed} of ${p.total} sections complete`}><i style={{ width: `${(p.completed / Math.max(1, p.total)) * 100}%` }} /></span>
        <Link to="/app/settings/financial-profile" className="hp-link fh-push">{missing.length ? "Complete your details" : "Review your details"} <ChevronRight aria-hidden /></Link>
      </section>
      <section className="mh-card fh-pad fh-pcard2">
        <h3 className="fh-h3 fh-iconhead"><span className="fh-tile fh-tile--sm"><UserRound aria-hidden /></span>Personal details</h3>
        <p className="fh-pbig">{name || "Add your name"}</p>
        <p className="fh-muted">{[p.partner ? `Partner ${p.partner}` : null, p.suburb].filter(Boolean).join(" · ") || "Add your partner and address"}</p>
        <Link to="/app/settings/profile" className="hp-link fh-push">Edit details <ChevronRight aria-hidden /></Link>
      </section>
    </div>
  );
}

/** How your HelloMaal Score works (Figma 337:5662), worded to match lib/score-formula.js. */
function HowScoreWorks({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const rows = [
    { k: "savings", t: "Liquidity: months of expenses you could cover, and how much of what comes in gets spent", w: "30%" },
    { k: "debt", t: "Debt-to-income: your debts and all your repayments compared with your income", w: "20%" },
    { k: "super", t: "Super adequacy: where your super is heading by 67, against the ASFA comfortable standard", w: "20%" },
    { k: "wealth", t: "Wealth accumulation: net worth against the middle for Australians your age, and its growth", w: "15%" },
    { k: "protection", t: "Risk protection: income protection, life cover, a signed will and power of attorney", w: "15%" },
  ];
  return (
    <FhDialog open={open} onOpenChange={onOpenChange} title="How your HelloMaal Score works"
      sub="Your score is out of 100. It combines five parts of your finances, each weighted by how much it matters to your financial health."
      footer={<button type="button" className="hp-btn hp-btn--ink hp-btn--block" onClick={() => onOpenChange(false)}>Got it</button>}>
      <ul className="fh-how">
        {rows.map((r) => { const Icon = PART_ICONS[r.k]; return <li key={r.k}><Icon aria-hidden /><span>{r.t}</span><b>{r.w}</b></li>; })}
      </ul>
      <p className="fh-dsub">Each part scores 0 to 100 from your own figures. If a figure is missing, that part is left out and the others count for more, so missing details never earn or cost you points. With under two weeks of expenses within reach, your score can’t go above 64.</p>
      <p className="fh-dsub">A home loan counts through its repayments, not its size. HECS-HELP only comes off your net worth. Ticking off a step doesn’t change your score, but changing the figures behind it does. It’s for education only.</p>
    </FhDialog>
  );
}

/* ───────────────────────── Steps view ───────────────────────── */

function StepsView({ data, tab, onTab, onOpen, onStart, actions }: {
  data: HealthData; tab: StepTab; onTab: (t: StepTab) => void; onOpen: (id: string) => void; onStart: (s: RecommendationAction) => void; actions: StepActions;
}) {
  const by: Record<StepTab, RecommendationAction[]> = {
    todo: data.steps.filter((s) => s.status === "pending").sort((a, b) => b.rank_score - a.rank_score),
    progress: data.steps.filter((s) => s.status === "in_progress").sort((a, b) => b.rank_score - a.rank_score),
    done: doneSteps(data.steps),
    dismissed: data.steps.filter((s) => s.status === "dismissed"),
  };
  const list = by[tab];
  const empty: Record<StepTab, string> = {
    todo: "Nothing to do right now. HelloMaal adds new steps as your accounts and profile change.",
    progress: "Steps you start show here.",
    done: "Steps you finish show here.",
    dismissed: "Steps you dismiss show here. You can move them back at any time.",
  };
  return (
    <div className="fh-grid">
      <div className="fh-main">
        <div className="fh-tabsrow">
          <h2 className="fh-h3 fh-tabs-title">Steps to consider</h2>
          <div className="fh-tabs" role="tablist" aria-label="Steps by status">
            {TABS.map((t) => (
              <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => onTab(t.key)}>
                {t.label}<span>{by[t.key].length}</span>
              </button>
            ))}
          </div>
          <span className="fh-updated fh-updated--row"><Clock3 aria-hidden />{updatedLabel(data.updated_at)}</span>
        </div>
        {list.length ? (
          <div role="tabpanel">
            <ol className="fh-steps">
              {list.map((s, i) => (
                <StepCard key={s.id} step={s} index={tab === "todo" || tab === "progress" ? i : undefined} top={tab === "todo" && i === 0}
                  onOpen={() => onOpen(s.id)} onStart={() => onStart(s)} onMenu={(a) => actions.menu(s, a)} />
              ))}
            </ol>
          </div>
        ) : tab === "todo" && !by.progress.length ? <AllDone data={data} /> : (
          <div className="mh-card fh-pad fh-empty" role="tabpanel"><CircleDashed aria-hidden /><p className="fh-muted">{empty[tab]}</p></div>
        )}
      </div>
      <div className="fh-side">
        <WhereFrom data={data} />
        <HowRanked />
        <RecentlyDone data={data} />
      </div>
    </div>
  );
}

function WhereFrom({ data }: { data: HealthData }) {
  const low = measuredParts(data.parts).filter((p) => p.lift).sort((a, b) => (b.lift ?? 0) - (a.lift ?? 0)).slice(0, 2);
  const counted = data.steps.filter((s) => s.status !== "dismissed");
  const done = counted.filter((s) => s.status === "completed").length;
  return (
    <section className="mh-card fh-pad" aria-labelledby="fh-where-h">
      <h3 id="fh-where-h" className="fh-h3">Where your steps come from</h3>
      <p className="fh-big fh-big--sm"><span className="fh-num-l">{data.score.score ?? "–"}</span><span className="fh-of">{data.score.score === null ? "No HelloMaal Score yet" : "HelloMaal Score, out of 100"}</span></p>
      {low.length === 2 && <p className="fh-muted">{low[0].label} ({low[0].score}) and {low[1].label} ({low[1].score}) have the most room to lift your score.</p>}
      <div className="fh-row fh-mt"><span>Steps done</span><b>{done} of {counted.length}</b></div>
      <span className="hp-bar hp-bar--6" aria-hidden><i style={{ width: `${counted.length ? (done / counted.length) * 100 : 0}%` }} /></span>
      <Link to="/app/financial-health" search={{ part: (low[0]?.key ?? "savings") as PartKey }} className="hp-link fh-mt">See score factors <ChevronRight aria-hidden /></Link>
    </section>
  );
}

/* ───────────────────────── Score factors ───────────────────────── */

function FactorsView({ data, part, onPart, onBack, onOpen, actions, onSaved }: {
  data: HealthData; part: string; onPart: (p: string) => void; onBack: () => void; onOpen: (id: string) => void; actions: StepActions; onSaved: () => void;
}) {
  const [how, setHow] = useState(false);
  const [banner, setBanner] = useState(() => { try { return localStorage.getItem(BANNER_KEY) !== "off"; } catch { return true; } });
  const current = data.parts.find((p) => p.key === part) ?? data.parts[0];
  const p = data.profile;
  const stepsFor = (key: string) => openSteps(data.steps).filter((s) => s.part === key);
  return (
    <div className="fh-stack">
      {banner && p.completed < p.total && (
        <div className="fh-banner" role="status">
          <CircleUserRound aria-hidden />
          <div><small>Profile in progress · {p.completed} of {p.total} sections</small><b>Complete your profile so your score and steps fit your situation</b></div>
          <Link to="/app/settings/financial-profile" className="hp-link">Complete profile <ChevronRight aria-hidden /></Link>
          <button type="button" className="fh-iconbtn" aria-label="Hide this message" onClick={() => { setBanner(false); try { localStorage.setItem(BANNER_KEY, "off"); } catch { /* ignore */ } }}><X aria-hidden /></button>
        </div>
      )}
      <div className="fh-grid fh-grid--even">
        <section className="mh-card fh-pad" aria-labelledby="fh-factors-h">
          <div className="fh-card-top">
            <button type="button" className="fh-back" onClick={onBack} aria-label="Back to Financial health"><ArrowLeft aria-hidden /></button>
            <h2 className="fh-label fh-grow" id="fh-factors-h">HelloMaal Score · {data.score.score ?? "not ready yet"}</h2>
          </div>
          <ul className="fh-ptiles">
            {data.parts.map((x) => {
              const Icon = PART_ICONS[x.key] ?? Gauge;
              const n = stepsFor(x.key).length;
              const todo = x.checks.filter((c) => c.state === "to_complete").length;
              const status = [n ? `${n} ${n === 1 ? "step" : "steps"}` : null, todo ? `${todo} to complete` : null].filter(Boolean).join(" · ") || "On track";
              return (
                <li key={x.key}>
                  <button type="button" aria-pressed={x.key === current.key} onClick={() => onPart(x.key)}>
                    <span className="fh-ptile-top"><Icon aria-hidden />{x.label}<ChevronRight aria-hidden /></span>
                    <SegBar value={x.score ?? 0} label={x.score === null ? `${x.label} not included yet` : `${x.label} ${x.score} out of 100`} />
                    <span className="fh-ptile-foot"><b>{x.score ?? "–"}</b><small>{status}</small></span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="fh-fine">Each part is weighted into your score. A part with missing details is left out. Select a part to see what we check.</p>
        </section>
        <PartDetail part={current} steps={stepsFor(current.key)} onHow={() => setHow(true)} onOpen={onOpen} actions={actions} expenses={p.expenses} canEditExpenses={p.expenses_source === "stated"} onSaved={onSaved} />
      </div>
      <HowScoreWorks open={how} onOpenChange={setHow} />
    </div>
  );
}

const ARC = 2 * Math.PI * 80 * 0.75;
function PartDetail({ part, steps, onHow, onOpen, actions, expenses, canEditExpenses, onSaved }: {
  part: Part; steps: RecommendationAction[]; onHow: () => void; onOpen: (id: string) => void; actions: StepActions; expenses: number | null; canEditExpenses: boolean; onSaved: () => void;
}) {
  const Icon = PART_ICONS[part.key] ?? Gauge;
  const groups: { state: PartCheck["state"][]; title: string }[] = [
    { state: ["to_complete"], title: "To complete" },
    { state: ["attention"], title: "Needs attention" },
    { state: ["on_track"], title: "On track" },
    { state: ["not_applicable"], title: "Doesn’t apply" },
  ];
  return (
    <section className="mh-card fh-pad fh-detail" aria-labelledby="fh-detail-h">
      <div className="fh-card-top">
        <h2 className="fh-label fh-grow" id="fh-detail-h"><Icon aria-hidden />{part.label} · {Math.round(part.weight * 100)}% weight</h2>
        <button type="button" className="fh-info" aria-label="How your HelloMaal Score works" onClick={onHow}><Info aria-hidden /></button>
      </div>
      <div className="hp-gauge fh-gauge" role="img" aria-label={part.score === null ? `${part.label} not included yet` : `${part.label} ${part.score} out of 100`}>
        <svg viewBox="0 0 180 180" width="180" height="180" aria-hidden>
          <circle cx="90" cy="90" r="80" fill="none" className="hp-gauge-track" strokeWidth="12" strokeDasharray={`${ARC} 999`} strokeLinecap="round" transform="rotate(135 90 90)" />
          <circle cx="90" cy="90" r="80" fill="none" stroke="currentColor" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(ARC * (part.score ?? 0)) / 100} 999`} strokeOpacity={part.score ? 1 : 0} transform="rotate(135 90 90)" />
        </svg>
        <span className="hp-num-xl" aria-hidden>{part.score ?? "–"}</span>
        <span className="hp-gauge-sub" aria-hidden>{part.score === null ? "not included yet" : "out of 100"}</span>
      </div>
      <p className="fh-summary"><Sparkles aria-hidden />{maskMoney(part.summary)}{part.lift ? ` This part can add up to ${part.lift} more ${part.lift === 1 ? "point" : "points"}.` : ""}</p>
      {steps.length > 0 && (
        <>
          <p className="fh-label fh-mt">Steps to consider</p>
          <ol className="fh-steps fh-steps--tight">
            {steps.map((s, i) => (
              <StepCard key={s.id} step={s} top={i === 0} compactChips onOpen={() => onOpen(s.id)} onStart={() => { onOpen(s.id); void actions.start(s); }} onMenu={(a) => actions.menu(s, a)} />
            ))}
          </ol>
        </>
      )}
      {groups.map((g) => {
        const items = part.checks.filter((c) => g.state.includes(c.state));
        if (!items.length) return null;
        return (
          <div key={g.title}>
            <p className="fh-label fh-mt">{g.title}</p>
            <ul className="fh-checks">
              {items.map((c) => <CheckRow key={c.key} check={c} part={part.key} expenses={expenses} canEditExpenses={canEditExpenses} onSaved={onSaved} />)}
            </ul>
          </div>
        );
      })}
      {!steps.length && <button type="button" className="hp-link fh-mt" onClick={() => openAdvisorPopup({ question: `Can you explain the ${part.label} part of my HelloMaal Score?` })}><Sparkles aria-hidden />Ask HelloMaal AI about {part.label.toLowerCase()}</button>}
    </section>
  );
}

const CHECK_ICON = { on_track: CircleCheck, to_complete: CircleDashed, attention: Info, not_applicable: Ban } as const;
const CHECK_LINK: Record<string, { to: string; search?: Record<string, string>; label: string }> = {
  "savings:cash": { to: "/app/accounts", label: "Add accounts" },
  "savings:spending": { to: "/app/spending/budget", label: "Open Budget" },
  "debt:income": { to: "/app/settings/financial-profile", search: { section: "income_tax" }, label: "Add income" },
  "debt:owed": { to: "/app/settings/financial-profile", search: { section: "debt_credit" }, label: "Answer in Financial profile" },
  "super:sg": { to: "/app/settings/financial-profile", search: { section: "super_savings" }, label: "Add super details" },
  "protection:cover": { to: "/app/settings/financial-profile", search: { section: "insurance" }, label: "Update insurance" },
  "protection:life": { to: "/app/settings/financial-profile", search: { section: "insurance" }, label: "Update insurance" },
  "protection:will": { to: "/app/settings/financial-profile", search: { section: "estate" }, label: "Update estate details" },
  "protection:attorney": { to: "/app/settings/financial-profile", search: { section: "estate" }, label: "Update estate details" },
};

/** Where a check that needs something sends the member. */
function checkLink(part: string, check: PartCheck) {
  if (check.state !== "to_complete" && check.state !== "attention") return undefined;
  if (!check.add_at) return CHECK_LINK[`${part}:${check.key}`];
  if (check.add_at === "profile") return { to: "/app/settings/profile", search: undefined, label: "Add date of birth" };
  return { to: "/app/settings/financial-profile", search: { section: check.add_at }, label: "Add details" };
}

function CheckRow({ check, part, expenses, canEditExpenses, onSaved }: { check: PartCheck; part: string; expenses: number | null; canEditExpenses: boolean; onSaved: () => void }) {
  const [open, setOpen] = useState(check.state === "to_complete");
  const Icon = CHECK_ICON[check.state];
  const link = checkLink(part, check);
  const askExpenses = part === "savings" && check.key === "expenses" && (check.state === "to_complete" || canEditExpenses);
  return (
    <li className="fh-check" data-state={check.state}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon aria-hidden /><span>{check.title}</span><ChevronDown aria-hidden className="fh-caret" />
      </button>
      {open && (
        <div className="fh-check-body">
          {check.body && <p>{maskMoney(check.body)}</p>}
          {askExpenses && <ExpensesForm initial={expenses} onSaved={onSaved} />}
          {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
          {link && <Link to={link.to} search={link.search as any} className="hp-link">{link.label} <ChevronRight aria-hidden /></Link>}
        </div>
      )}
    </li>
  );
}

/** Monthly spending, for members without transactions or a budget to work it out from. */
function ExpensesForm({ initial, onSaved }: { initial: number | null; onSaved: () => void }) {
  const [amount, setAmount] = useState(initial ? String(Math.round(initial)) : "");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 100 || n > 200000) { setErr("Enter an amount from $100 to $200,000 a month."); return; }
    setSaving(true);
    try {
      const r = await fetch("/api/v1/profile", { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ monthly_expenses: n }) });
      if (!r.ok) throw new Error();
      toast("Monthly expenses saved", { toasterId: FH_TOASTER, icon: <CircleCheck aria-hidden /> });
      onSaved();
    } catch { setErr("We couldn’t save that. Try again."); }
    finally { setSaving(false); }
  }
  return (
    <form className="fh-inline-form" onSubmit={save} noValidate>
      <label htmlFor="fh-expenses">Monthly expenses ($)</label>
      <div>
        <input id="fh-expenses" className="fh-input" inputMode="numeric" placeholder="4,500" value={amount ? Number(amount).toLocaleString("en-AU") : ""} onChange={(e) => { setAmount(e.target.value.replace(/[^\d]/g, "").slice(0, 7)); setErr(null); }} aria-invalid={err ? true : undefined} aria-describedby={err ? "fh-expenses-err" : undefined} />
        <button type="submit" className="hp-btn hp-btn--ink" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
      {err && <small id="fh-expenses-err" className="fh-err">{err}</small>}
    </form>
  );
}

export { askAboutStep };
